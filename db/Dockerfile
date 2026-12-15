FROM mysql:5.7
# utf8mb4 everywhere (Hebrew, emoji); 5.7 defaults to latin1
COPY my.cnf /etc/mysql/conf.d/nipo.cnf
# scripts in this folder run once, on first start of an empty data directory
COPY migrations/ /docker-entrypoint-initdb.d/
