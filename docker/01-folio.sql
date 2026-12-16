\set app_secret `cat /run/folio-db/app`
CREATE ROLE folio_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_secret';
GRANT CONNECT, CREATE ON DATABASE folio TO folio_app;
ALTER ROLE folio_app SET search_path = folio_selfhost;
