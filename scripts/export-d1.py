#!/usr/bin/env python3
"""Export a verified 4.0 SQLite snapshot as bounded D1 import statements."""
import argparse
import os
from pathlib import Path
import sqlite3


TABLES = ('users', 'sessions', 'expenses', 'budgets', 'preferences', 'allowances',
          'operations', 'recurrences', 'recovery', 'plans', 'policy_payments', 'card_statements', 'loan_terms', 'loan_payments', 'loan_adjustments')
RECEIPT_CHUNK = 40_000


def identifier(value):
    return '"' + value.replace('"', '""') + '"'


def literal(value):
    if value is None:
        return 'NULL'
    if isinstance(value, int):
        return str(value)
    if '\x00' in value:
        return "CAST(X'" + value.encode().hex() + "' AS TEXT)"
    return "'" + value.replace("'", "''") + "'"


def export(source, output):
    with sqlite3.connect(source.resolve().as_uri() + '?mode=ro', uri=True) as db:
        db.row_factory = sqlite3.Row
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ValueError('SQLite integrity check failed')
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('SQLite foreign key check failed')

        def emit(statement):
            if len(statement.encode()) >= 100_000:
                raise ValueError('Statement exceeds D1 limit')
            output.write(statement + ';\n')

        for table in TABLES:
            schema = db.execute("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?",
                                (table,)).fetchone()
            if not schema and table in ('plans','policy_payments','card_statements'):
                continue
            if not schema:
                raise ValueError(f'Upgrade the snapshot to 4.0 first. Missing table {table}')
            emit(schema['sql'])
            if table == 'sessions':
                # Destination requires a fresh login from every member.
                continue
            for row in db.execute('SELECT * FROM ' + identifier(table)):
                values = dict(row)
                receipt = values.get('receipt')
                if receipt and len(receipt) > RECEIPT_CHUNK:
                    values['receipt'] = ''
                large_pref = table == 'preferences' and len(values['value'].encode()) > RECEIPT_CHUNK
                if large_pref:
                    original = values['value']
                    values['value'] = ''
                columns = ','.join(map(identifier, values))
                data = ','.join(map(literal, values.values()))
                emit(f'INSERT INTO {identifier(table)} ({columns}) VALUES ({data})')
                if large_pref:
                    for start in range(0, len(original), 10000):
                        emit('UPDATE preferences SET value=value||' + literal(original[start:start+10000]) +
                             ' WHERE user_id=' + str(values['user_id']) + ' AND key=' + literal(values['key']))
                if receipt and values['receipt'] == '':
                    for start in range(0, len(receipt), RECEIPT_CHUNK):
                        chunk = literal(receipt[start:start + RECEIPT_CHUNK])
                        emit(f'UPDATE expenses SET receipt=receipt||{chunk} WHERE id={values["id"]}')
        for row in db.execute("SELECT sql FROM sqlite_schema WHERE type IN ('index','trigger') AND sql IS NOT NULL"):
            emit(row['sql'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    fd = os.open(args.destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as file:
            export(args.source, file)
    except Exception:
        args.destination.unlink()
        raise


if __name__ == '__main__':
    main()
