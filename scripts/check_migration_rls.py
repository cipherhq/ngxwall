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
    # Inspect function/DO bodies for dynamic SQL before excluding them from
    # CREATE TABLE analysis; strings alone must not count as executable code.
    scan = re.sub(r"'(?:''|[^'])*'", "''", sql, flags=re.S)
    # PostgreSQL trigger declarations use EXECUTE FUNCTION/PROCEDURE as static
    # grammar. Exempt the complete FOR EACH trigger clause, not EXECUTE alone.
    scan = re.sub(rf'\bfor\s+each\s+(?:row|statement)\s+execute\s+(?:function|procedure)\s+{TABLE}\s*\([^;]*\)\s*;',
                  'static_trigger;', scan, flags=re.I | re.S)
    # Remove only static function privilege syntax with simple type and role names.
    # Never exempt generic EXECUTE statements or arbitrary statement bodies.
    scan = re.sub(rf'\b(?:grant|revoke)\s+(?:all|execute)\s+on\s+function\s+{TABLE}\s*\(\s*[a-z_0-9,\s]*\)\s+(?:to|from)\s+[a-z_0-9,\s]+;',
                  'static_privilege;', scan, flags=re.I)
    if re.search(r'\b(?:execute|format)\b', scan, re.I):
        return ['dynamic SQL requires a stronger migration check']
    # A table declared inside a DO/function body is not a reliable top-level
    # migration statement; reject it rather than silently bypass the RLS guard.
    for body in re.findall(r'\$([a-z_0-9]*)\$(.*?)\$\1\$', scan, flags=re.S | re.I):
        if re.search(r'\bcreate\s+(?:(?:unlogged|temporary|temp)\s+)?table\b', body[1], re.I):
            return ['table creation inside a function or DO block requires a stronger migration check']
    # Bodies and literals cannot count as top-level executable DDL.
    sql = re.sub(r"\$([a-z_0-9]*)\$.*?\$\1\$|'(?:''|[^'])*'", "''", sql,
                 flags=re.S | re.I)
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
