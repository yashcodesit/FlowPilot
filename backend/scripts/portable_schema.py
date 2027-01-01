"""Filter pg_restore --schema-only output for a stock PostgreSQL restore drill."""
import re
import sys

NEON_ATTRIBUTE = re.compile(
    rb"ALTER TABLE ONLY public\.[a-z_]+ ALTER COLUMN [a-z_]+ SET \(pg_attver=[0-9]+\);"
)


def filter_schema(source, target):
    for line in source:
        if not NEON_ATTRIBUTE.fullmatch(line.rstrip(b"\r\n")):
            target.write(line)


if __name__ == "__main__":
    filter_schema(sys.stdin.buffer, sys.stdout.buffer)
