import unittest
from unittest.mock import patch
from fulfillment_oci_main import passed, verify, Waiting, REPOSITORY

class CheckPolicy(unittest.TestCase):
    def setUp(self):
        self.old = dict(name='title', head_sha='a', app={'id':1}, status='completed',
                        started_at='2026-12-14T06:27:22Z', id=1, conclusion='failure')
        self.new = dict(self.old, started_at='2026-12-14T06:27:42Z', id=2, conclusion='success')

    def test_correction(self):
        for runs in ([self.old, self.new], [self.new, self.old]):
            self.assertTrue(passed(runs, 'a', [('title',1)]))

    def test_non_success(self):
        for result in ('failure','cancelled','skipped','neutral','timed_out',None):
            self.assertFalse(passed([dict(self.old, conclusion='success'),dict(self.new, conclusion=result)],'a',[('title',1)]))

    def test_pending(self):
        for status in ('queued','in_progress'):
            self.assertFalse(passed([self.new,dict(self.new,id=3,status=status,started_at=None)],'a',[('title',1)]))

    def test_isolation(self):
        for other in (dict(self.new,head_sha='b'),dict(self.new,app={'id':2}),dict(self.new,name='other')):
            self.assertFalse(passed([self.old,other],'a',[('title',1)]))
        self.assertFalse(passed([self.old,dict(self.new,app={'id':2})],'a',[('title',-1)]))
        self.assertFalse(passed([self.new],'a',[('title',1),('tests',1)]))

    def test_tie(self):
        self.assertTrue(passed([self.new,dict(self.old,started_at=self.new['started_at'])],'a',[('title',1)]))

    def test_merge_requires_separate_main_ci(self):
        head, merge = 'a' * 40, 'b' * 40
        branch = {'protection': {'enabled': True, 'required_status_checks': {
            'checks': [{'context': name, 'app_id': 1} for name in ('title', 'Check', 'MySQL integration tests')]
        }}}
        pr = dict(merged_at='2026-12-14T06:31:00Z', merge_commit_sha=merge, number=42,
                  base={'ref': 'main', 'repo': {'full_name': REPOSITORY}}, head={'sha': head})
        runs = {
            head: [dict(self.old, head_sha=head), dict(self.new, head_sha=head),
                   dict(self.new, head_sha=head, name='Check'),
                   dict(self.new, head_sha=head, name='MySQL integration tests')],
            merge: [dict(self.new, head_sha=merge, name='Check')],
        }
        with patch('fulfillment_oci_main.request', side_effect=[branch, [pr], branch, [pr]]), \
                patch('fulfillment_oci_main.checks', side_effect=runs.get):
            with self.assertRaisesRegex(Waiting, 'waiting_for_merged_main_ci'):
                verify(merge)
            runs[merge].append(dict(self.new, head_sha=merge, name='MySQL integration tests'))
            self.assertEqual(verify(merge), 42)


if __name__ == '__main__':
    unittest.main()
