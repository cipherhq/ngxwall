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
SUMMARY_SHA='41c46a7389f42b2dfeaa1b160e852bdca739a09ca91fc27721dc4d39b4d567a3'
SHARES_SHA='a6729a70de34b0fda4f8b805ed415185a133dd50bc2364c0a26ba61fc6f5a2e6'
ROWS_SHA='11e6623fc7107fe3152d695dcbd5625065f112ce6a2a3335a074d309f7196f11'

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

def reconciliation_sql(actor_id: str, receipt: str) -> str:
    """Build a read-only check for this exact intended owner and decision."""
    try:
        actor=uuid.UUID(actor_id)
    except (ValueError,TypeError,AttributeError):
        raise ValueError('Invalid actor id') from None
    if str(actor)!=actor_id or not isinstance(receipt,str) or not re.fullmatch(r'call_[A-Za-z0-9_-]{1,75}',receipt):
        raise ValueError('Invalid recovery identity')
    draft=DRAFT.read_bytes()
    if sha256(draft).hexdigest()!=DRAFT_SHA256:
        raise ValueError('Recovery draft hash mismatch')
    text=draft.decode('utf-8')
    start='raw_records constant text:=$records$'
    end='$records$;'
    if text.count(start)!=1 or text.count(end)!=1:
        raise ValueError('Pinned recovery rows unavailable')
    rows=text.split(start,1)[1].split(end,1)[0]
    if sha256(rows.encode('utf-8')).hexdigest()!=ROWS_SHA:
        raise ValueError('Pinned recovery rows changed')
    audit=('cache-only:2026-12-02:actor='+actor_id+':decision='+receipt+':rows='+ROWS_SHA+
           ':summary='+SUMMARY_SHA+':shares='+SHARES_SHA)
    return ("with expected as (select value as x from jsonb_array_elements($records$"+rows+"$records$::jsonb)) "
            "select (select count(*) from public.market_eod_prices where market='NGX' and trade_date=date'2026-12-02') as price_count, "
            "exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-02') as session_exists, "
            "exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-02' and source_url='"+SOURCE_URL+"' and body_sha256='"+SUMMARY_SHA+"' and row_count=147 and identities=(select jsonb_agg(jsonb_build_object('symbol',x->>'symbol','name',x->>'name') order by x->>'symbol') from expected)) as matching_session, "
            "(select count(*)=147 from expected e join public.market_eod_prices p on p.market='NGX' and p.trade_date=date'2026-12-02' and p.symbol=e.x->>'symbol' join public.market_instruments i on i.market=p.market and i.symbol=p.symbol where i.name=e.x->>'name' and i.currency=e.x->>'currency' and p.currency=e.x->>'currency' and p.close is not distinct from (e.x->>'close')::numeric and p.open is not distinct from (e.x->>'open')::numeric and p.high is not distinct from (e.x->>'high')::numeric and p.low is not distinct from (e.x->>'low')::numeric and p.volume is not distinct from (e.x->>'volume')::bigint and p.change_pct is not distinct from (e.x->>'changePct')::numeric and p.market_cap is not distinct from (e.x->>'marketCap')::numeric and p.source_url='"+SOURCE_URL+"') as matching_rows, "
            "exists(select 1 from public.market_import_runs where status='success' and source_url='"+SOURCE_URL+"') as any_success, "
            "exists(select 1 from public.market_import_runs where status='success' and source_url='"+SOURCE_URL+"' and input_id='"+audit+"') as matching_success;")

def reconcile_execution(response_kind: str, evidence: dict | None) -> str:
    """Never infer rollback from a timeout, empty read, or inconsistent state.

    'server_rollback' is reserved for a complete database error response that
    establishes the attempted transaction rolled back, not a transport error.
    """
    if response_kind not in ('server_rollback','uncertain','success') or not isinstance(evidence,dict):
        return 'outcome_unknown'
    count=evidence.get('price_count')
    keys=('session_exists','matching_session','matching_rows','any_success','matching_success')
    if type(count) is not int or any(type(evidence.get(key)) is not bool for key in keys):
        return 'outcome_unknown'
    if count==147 and all(evidence[key] for key in keys):
        return 'success_verified'
    if response_kind=='server_rollback' and count==0 and not any(evidence[key] for key in keys):
        return 'rollback_confirmed'
    return 'outcome_unknown'

def failure_record_sql(attempt_id: str, database_error: str, reconciliation: str) -> str:
    """Generate a separately executed, bounded failure record; no raw error."""
    if reconciliation!='rollback_confirmed':
        raise ValueError('Confirmed rollback required')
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
