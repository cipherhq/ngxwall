#!/usr/bin/env python3
"""Classify a PR diff conservatively, using NUL-delimited Git paths."""
import os
import re
import subprocess
import sys


def docs_only(base: str, head: str) -> bool:
    # Never interpret an untrusted argument as a Git option or revision expression.
    if not all(re.fullmatch(r'[0-9a-fA-F]{40}', value) for value in (base, head)):
        return False
    result = subprocess.run(
        ['git', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames',
         '--name-only', '-z', base, head, '--'],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False,
    )
    if result.returncode or not result.stdout or not result.stdout.endswith(b'\0'):
        return False
    paths = result.stdout[:-1].split(b'\0')
    return all(path and (path.startswith((b'specs/', b'docs/', b'design/'))
                         or path.endswith(b'.md')) for path in paths)


def main() -> None:
    try:
        allowed = len(sys.argv) == 3 and docs_only(sys.argv[1], sys.argv[2])
    except OSError:
        allowed = False
    value = 'true' if allowed else 'false'
    print(f'Docs-only classification: {value}')
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as handle:
            handle.write(f'docs_only={value}\n')
    elif not allowed:
        # Useful when running manually: non-docs is not an error.
        print('Full quality checks required.')


if __name__ == '__main__':
    main()
