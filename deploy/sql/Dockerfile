# SQL Server de la démonstration en ligne (Fly.io). Tourne en root : le volume Fly monté sur /var/opt/mssql appartient à root.
FROM mcr.microsoft.com/mssql/server:2022-latest
USER root
COPY restaurer.sh executer.sh /opt/beko/
