import datetime as dt
import unittest
from unittest.mock import patch
import dec2_cache_protocol as p

class RecoveryProtocolTest(unittest.TestCase):
    def test_preparation_requires_verified_operator_input_and_a_current_window(self):
        now=dt.datetime(2026,12,2,22,tzinfo=dt.timezone.utc)
        sql=p.prepare_after_chat_verification('call_test',now+dt.timedelta(minutes=5),now)
        self.assertIn("decision text:='call_test'",sql)
        self.assertIn("expires timestamptz:='2026-12-02 22:05:00+00'",sql)
        self.assertNotIn("decision text:='PENDING_OWNER_APPROVAL'",sql)
        for receipt in ('','2026-12-02',"call_test';select secret--"):
            with self.assertRaises(ValueError): p.prepare_after_chat_verification(receipt,now+dt.timedelta(minutes=5),now)
        for expiry in (now,now+dt.timedelta(minutes=31),dt.datetime(2026,12,2,22)):
            with self.assertRaises(ValueError): p.prepare_after_chat_verification('call_test',expiry,now)
        with patch.object(p,'DRAFT_SHA256','0'*64),self.assertRaises(ValueError):
            p.prepare_after_chat_verification('call_test',now+dt.timedelta(minutes=5),now)

    def test_failure_mapping_is_fixed_and_never_interpolates_exception_text(self):
        ident='12ad26b6-1c34-4b2c-9bc0-39fd694e1c6d'
        sql=p.failure_record_sql(ident,'ERROR:  Retained source evidence changed','rollback_confirmed')
        self.assertIn("'source_evidence_changed'",sql)
        self.assertIn("'cache_recovery'",sql)
        hostile="ERROR: password=SYNTHETIC_SECRET'; DROP TABLE x; --"
        safe=p.failure_record_sql(ident,hostile,'rollback_confirmed')
        self.assertIn("'database_error'",safe)
        self.assertNotIn('SYNTHETIC_SECRET',safe)
        self.assertNotIn('DROP',safe)
        self.assertEqual(p.failure_reason('ERROR: Issuer identity conflict\nCONTEXT: secret'),'database_error')
        for invalid in ('',ident+';drop',ident.upper()):
            with self.assertRaises(ValueError): p.failure_record_sql(invalid,'anything','rollback_confirmed')

    def test_timeouts_are_not_rollback_and_inconsistent_results_are_unknown(self):
        empty={'price_count':0,'session_exists':False,'matching_session':False,'matching_rows':False,'any_success':False,'matching_success':False}
        complete={'price_count':147,'session_exists':True,'matching_session':True,'matching_rows':True,'any_success':True,'matching_success':True}
        self.assertEqual(p.reconcile_execution('uncertain',empty),'outcome_unknown')
        self.assertEqual(p.reconcile_execution('uncertain',None),'outcome_unknown')
        self.assertEqual(p.reconcile_execution('uncertain',complete),'success_verified')
        self.assertEqual(p.reconcile_execution('server_rollback',complete),'success_verified')
        self.assertEqual(p.reconcile_execution('server_rollback',empty),'rollback_confirmed')
        for field in complete:
            partial=complete.copy();partial[field]=False if field!='price_count' else 146
            self.assertEqual(p.reconcile_execution('uncertain',partial),'outcome_unknown')
            self.assertEqual(p.reconcile_execution('server_rollback',partial),'outcome_unknown')
        with self.assertRaises(ValueError):
            p.failure_record_sql('12ad26b6-1c34-4b2c-9bc0-39fd694e1c6d','timeout','outcome_unknown')

    def test_reconciliation_is_read_only_and_binds_exact_owner_receipt(self):
        actor='12ad26b6-1c34-4b2c-9bc0-39fd694e1c6d'
        sql=p.reconciliation_sql(actor,'call_test')
        self.assertTrue(sql.startswith('with expected as (select '))
        self.assertIn('actor='+actor+':decision=call_test',sql)
        self.assertIn(p.SUMMARY_SHA,sql)
        self.assertIn(p.ROWS_SHA,sql)
        with self.assertRaises(ValueError):p.reconciliation_sql(actor,"call_x';delete")

    def test_failed_or_unconfirmed_status_insert_is_never_reported_as_recorded(self):
        ident='12ad26b6-1c34-4b2c-9bc0-39fd694e1c6d'
        self.assertEqual(p.failure_record_outcome(ident,False),'failure_recorded')
        self.assertEqual(p.failure_record_outcome(ident,True),'failure_record_unconfirmed')
        self.assertEqual(p.failure_record_outcome(None,False),'failure_record_unconfirmed')
        self.assertEqual(p.failure_record_outcome('invalid',False),'failure_record_unconfirmed')

if __name__=='__main__': unittest.main()
