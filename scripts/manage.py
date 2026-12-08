"""Initialize the private SQLite database and make verified backups."""
import argparse
import os
import sqlite3
from contextlib import closing
from getpass import getpass
from pathlib import Path

from server_app import connection, init_database, password_record, set_password


def backup_database(source, destination):
    source = Path(source).resolve(strict=True)
    destination = Path(destination).resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(descriptor)
    try:
        with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True, timeout=15)) as db:
            with closing(sqlite3.connect(destination)) as copy:
                db.backup(copy)
                if copy.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='admin_sessions'").fetchone():
                    with copy:
                        copy.execute('DELETE FROM admin_sessions')
                if copy.execute('PRAGMA integrity_check').fetchone() != ('ok',):
                    raise RuntimeError('备份未通过完整性检查')
    except BaseException:
        destination.unlink(missing_ok=True)
        raise


def initialize(path, replace=False):
    db_path = init_database(path)
    password = getpass('管理密码（9–128 字符）：')
    if password != getpass('重复管理密码：'):
        raise ValueError('两次密码不同')
    with connection(db_path) as db:
        db.execute('BEGIN IMMEDIATE')
        if password_record(db) and not replace:
            raise ValueError('该数据库已有管理密码')
        set_password(db, password, replace=replace)
    print(f'管理员密码已保存到 {db_path}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    init = commands.add_parser('init')
    init.add_argument('database', type=Path)
    init.add_argument('--reset-password', action='store_true')
    backup = commands.add_parser('backup')
    backup.add_argument('source', type=Path)
    backup.add_argument('destination', type=Path)
    args = parser.parse_args()
    try:
        if args.command == 'init':
            initialize(args.database, args.reset_password)
        else:
            backup_database(args.source, args.destination)
            print(f'备份已验证：{args.destination}')
    except (OSError, RuntimeError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f'{exc}\n')
