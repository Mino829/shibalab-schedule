-- Run as the database owner after applying the migrations.
create extension if not exists pg_cron;
select cron.schedule('shibalab-purge-guests', '12 19 * * *', $$select shibalab.purge_expired_guests();$$);
