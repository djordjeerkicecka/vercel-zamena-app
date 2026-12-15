-- Continue the existing sequence. Stored ticket numbers and shipment references stay unchanged.
create or replace function public.generate_ticket_number()
returns text
language plpgsql
as $$
declare
  next_val bigint;
begin
  next_val := nextval('public.ticket_number_seq');
  return 'TZ-' || lpad(next_val::text, greatest(5, length(next_val::text)), '0');
end;
$$;
