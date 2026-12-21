#!/bin/sh
set -eu
# Initialized by the Postgres image only on a fresh volume.
psql -v ON_ERROR_STOP=1 --username postgres --dbname uno --set=app_password="$UNO_DB_PASSWORD" <<'SQL'
CREATE ROLE uno_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA uno AUTHORIZATION uno_app;
GRANT CONNECT, CREATE ON DATABASE uno TO uno_app;
SQL
