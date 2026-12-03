"""Prepare *disabled* cache-recovery SQL and safe separate failure logging.

This module cannot authenticate the owner or inspect a Codex chat. The operator
must verify the actual user's answer in the active chat first, using the
protocol. A receipt is an audit reference, not authentication. It never opens a
database connection; all SQL execution remains a deliberate Supabase MCP call.
"""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from pathlib import Path
import re
import uuid

DRAFT_SHA256='b4801687513ef611061fb4e67b25afab57eebd5934fa838353731e65f08eb33d'
DRAFT=Path(__file__).with_name('dec2-cache-only-recovery.sql')
SOURCE_URL='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2002-12-2026.pdf'

# These are exact, fixed messages produced by the reviewed SQL. No raw error,
# stack, credentials, SQL text or provider content is included in status rows.
_FAILURES={
    'NGX collection disabled':'collection_disabled',
    'NGX calendar conflict':'calendar_conflict',
    'Document receipts unavailable':'document_receipts_missing',
    'Original requests unavailable':'original_requests_missing',
    'Cached documents unavailable':'cached_documents_missing',
    'Retained source evidence changed':'source_evidence_changed',
    'Reviewed rows changed':'row_digest_mismatch',
    'Incomplete source universe':'incomplete_universe',
    'Session already exists':'session_conflict',
    'Invalid source row':'invalid_source_row',
    'Issuer identity conflict':'issuer_identity_conflict',
    'Incomplete price publication':'incomplete_publication',
    'Recovery fence expired':'recovery_fence_expired',
    'Owner decision or recovery deadline unavailable':'decision_or_deadline_invalid',
}

def prepare_after_chat_verification(receipt: str, expires: datetime, now: datetime) -> str:
    """Prepare a bounded attempt after the operator verified the chat answer.

    This function deliberately does not claim to verify chat provenance. Do not
    invoke it unless each mandatory out-of-band verification step has passed.
    """
    draft=DRAFT.read_bytes()
    if sha256(draft).hexdigest()!=DRAFT_SHA256:
        raise ValueError('Recovery draft hash mismatch')
    if not isinstance(receipt,str) or not re.fullmatch(r'call_[A-Za-z0-9_-]{1,75}',receipt):
        raise ValueError('Invalid decision reference')
    if now.utcoffset() is None or expires.utcoffset() is None:
        raise ValueError('UTC instants required')
    now=now.astimezone(timezone.utc);expires=expires.astimezone(timezone.utc)
    if not now<expires<=now+timedelta(minutes=30):
        raise ValueError('Invalid recovery deadline')
    sql=draft.decode('utf-8')
    decision="decision text:='PENDING_OWNER_APPROVAL'"
    deadline="expires timestamptz:='2000-01-01 00:00:00+00'"
    if sql.count(decision)!=1 or sql.count(deadline)!=1:
        raise ValueError('Recovery placeholders changed')
    return sql.replace(decision,"decision text:='"+receipt+"'",1).replace(deadline,"expires timestamptz:='"+expires.strftime('%Y-%m-%d %H:%M:%S+00')+"'",1)

def failure_reason(database_error: str) -> str:
    """Map one exact database error to a safe reason; everything else is generic."""
    if not isinstance(database_error,str):
        return 'database_error'
    # psql/MCP commonly prefixes ERROR:. Do not search within arbitrary text.
    value=database_error.strip()
    if value.startswith('ERROR:'):
        value=value[6:].strip()
    return _FAILURES.get(value,'database_error')

def failure_record_sql(attempt_id: str, database_error: str) -> str:
    """Generate a separately executed, bounded failure record; no raw error."""
    try:
        parsed=uuid.UUID(attempt_id)
    except (ValueError,TypeError,AttributeError):
        raise ValueError('Invalid attempt id') from None
    if str(parsed)!=attempt_id:
        raise ValueError('Canonical attempt id required')
    reason=failure_reason(database_error)
    input_id='2026-12-02:cache-only:'+attempt_id
    return ("insert into public.market_import_runs(market,status,source_url,failure_stage,failure_reason,input_id) "
            "values('NGX','failed','"+SOURCE_URL+"','cache_recovery','"+reason+"','"+input_id+"') "
            "returning id;")

def failure_record_outcome(returned_id: str | None, execution_failed: bool) -> str:
    """Never claim status was recorded without a successful insert and UUID."""
    if execution_failed:
        return 'failure_record_unconfirmed'
    try:
        if str(uuid.UUID(returned_id))==returned_id:
            return 'failure_recorded'
    except (ValueError,TypeError,AttributeError):
        pass
    return 'failure_record_unconfirmed'
