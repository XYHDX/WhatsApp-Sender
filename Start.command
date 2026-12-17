#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
for interpreter in python3 python3.15 python3.14 python3.13 python3.12 python3.11 python3.10 /usr/bin/python3
do
    if "$interpreter" -B -c 'import pyexpat, ssl, sys; assert sys.version_info >= (3, 9)' 2>/dev/null
    then
        exec "$interpreter" -B app.py "$@"
    fi
done
echo "Install Python 3.9 or newer with XML and SSL support from https://www.python.org/downloads/."
exit 1
