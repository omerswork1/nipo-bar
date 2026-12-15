FROM mysql:8.4
# scripts in this folder run once, on first start of an empty data directory
COPY migrations/ /docker-entrypoint-initdb.d/
