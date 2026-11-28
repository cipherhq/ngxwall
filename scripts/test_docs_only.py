import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from classify_docs_only import docs_only


class ClassificationTest(unittest.TestCase):
    def setUp(self):
        self.old_cwd = os.getcwd()
        self.temp = tempfile.TemporaryDirectory()
        os.chdir(self.temp.name)
        self.git('init', '-q')
        self.git('config', 'user.email', 'test@example.invalid')
        self.git('config', 'user.name', 'CI Test')
        Path('app.ts').write_text('original')
        self.git('add', '.')
        self.git('commit', '-qm', 'base')
        self.base = self.git('rev-parse', 'HEAD').strip()

    def tearDown(self):
        os.chdir(self.old_cwd)
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(['git', *args], text=True)

    def commit(self):
        self.git('add', '-A')
        self.git('commit', '-qm', 'change')
        return self.git('rev-parse', 'HEAD').strip()

    def test_docs_paths_only(self):
        for name in ['design/example.html', 'docs/guide.txt', 'specs/example.md', 'misc/readme.md']:
            path = Path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('content')
        self.assertTrue(docs_only(self.base, self.commit()))

    def test_mixed_paths_require_full_checks(self):
        Path('design').mkdir()
        Path('design/example.html').write_text('content')
        Path('app.ts').write_text('changed')
        self.assertFalse(docs_only(self.base, self.commit()))

    def test_rename_from_code_to_docs_requires_full_checks(self):
        Path('docs').mkdir()
        Path('app.ts').rename('docs/app.ts')
        self.assertFalse(docs_only(self.base, self.commit()))

    def test_invalid_and_empty_diffs_require_full_checks(self):
        self.assertFalse(docs_only(self.base, self.base))
        self.assertFalse(docs_only('--help', self.base))
        self.assertFalse(docs_only('0' * 40, self.base))

    def test_newline_filename_does_not_hide_code(self):
        Path('docs').mkdir()
        Path('docs/safe.md\napp.ts').write_text('x')
        Path('real.ts').write_text('x')
        self.assertFalse(docs_only(self.base, self.commit()))


if __name__ == '__main__':
    unittest.main()
