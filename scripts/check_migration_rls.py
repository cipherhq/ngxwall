"""Fail closed when a new migration table has no explicit RLS enable statement.

Static CI guard only. Database role tests and MCP advisors remain required.
Dynamic SQL and CREATE TABLE AS are disallowed by this guard.
"""
from pathlib import Path
import re
import sys

IDENT = r'(?:"[^"]+"|[a-z_][a-z_0-9]*)'
TABLE = rf'{IDENT}(?:\s*\.\s*{IDENT})?'


def missing_rls(sql: str) -> list[str]:
    sql = re.sub(r'/\*.*?\*/|--[^\n]*', '', sql, flags=re.S)
    # Strings cannot count as executable DDL (including function bodies).
    sql = re.sub(r"\$([a-z_0-9]*)\$.*?\$\1\$|'(?:''|[^'])*'", "''", sql,
                 flags=re.S | re.I)
    if re.search(r'\b(?:execute|format)\b', sql, re.I):
        return ['dynamic SQL requires a stronger migration check']
    created = re.findall(rf'\bcreate\s+(?:(?:unlogged|temporary|temp)\s+)?table\s+(?:if\s+not\s+exists\s+)?({TABLE})', sql, re.I)
    enabled = re.findall(rf'\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?({TABLE})\s+enable\s+row\s+level\s+security\s*;', sql, re.I)
    def canonical(name: str) -> str:
        parts = re.findall(IDENT, name)
        normalized = [p[1:-1] if p.startswith('"') else p.lower() for p in parts]
        return '.'.join(normalized if len(normalized) > 1 else ['public', *normalized])
    enabled_names = {canonical(name) for name in enabled}
    missing = [name for name in created if canonical(name) not in enabled_names]
    if re.search(r'\bdisable\s+row\s+level\s+security\b', sql, re.I):
        missing.append('RLS disable statement is forbidden')
    return missing


if __name__ == '__main__':
    failures = []
    for path in sorted(Path('supabase/migrations').glob('*.sql')):
        failures.extend(f'{path}: {name}' for name in missing_rls(path.read_text()))
    if failures:
        print('\n'.join(failures), file=sys.stderr)
        sys.exit(1)
    print('Migration RLS guard passed (live RLS tests are separately required).')
