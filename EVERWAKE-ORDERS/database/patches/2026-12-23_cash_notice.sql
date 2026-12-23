-- =====================================================================
-- Everwake Orders · patch 2026-12-23 · "the customer was told" only when true
-- Switching an order to cash always recorded that the customer was told, even
-- for a QR order whose customer never asked for WhatsApp. Now it says so only
-- when a message was sent, on the order board and in the order's history.
-- Run after 2026-12-04_retention.sql. Safe to run again.
-- =====================================================================

create or replace function everwake.set_order_payment(p_order bigint, p_action text, p_notify boolean default true)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  o everwake.orders%rowtype;
  t everwake.tenants%rowtype;
  v_q jsonb;
  v_sent boolean := false;
begin
  select * into o from everwake.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  perform everwake.require_role(o.tenant_id, array['owner', 'manager', 'staff']);
  if everwake.current_user_id() is not null and not everwake.can_see_branch(o.tenant_id, o.branch_id) then
    raise exception 'not allowed for this branch' using errcode = '42501';
  end if;
  select * into t from everwake.tenants where id = o.tenant_id;

  if p_action = 'cash' then
    if o.payment_status = 'paid' then raise exception 'This order is already paid online'; end if;
    update everwake.payments set status = 'cancelled', updated_at = now() where order_id = o.id and status in ('creating', 'pending');
    update everwake.orders set payment_method = 'cash', payment_status = 'none', updated_at = now() where id = o.id;
    if coalesce(p_notify, true) then
      v_q := everwake.queue_customer_message(o.tenant_id, o.wa_id, 'order_status',
        everwake.payment_message(o.tenant_id, o.wa_id, 'payment_cash', jsonb_build_object('order_no', o.order_no)),
        p_user => everwake.current_user_id());
      -- a QR order whose customer never asked for WhatsApp (016): nothing went out
      v_sent := not coalesce((v_q ->> 'skipped')::boolean, false);
    end if;
    insert into everwake.order_events (tenant_id, order_id, status, by_role, by_user, notified)
    values (o.tenant_id, o.id, 'payment_cash', 'staff', everwake.current_user_id(), v_sent);
  elsif p_action = 'mark_paid' then
    update everwake.payments set status = 'cancelled', updated_at = now() where order_id = o.id and status in ('creating', 'pending');
    update everwake.orders set payment_status = 'paid', paid_at = now(), paid_amount = o.total, updated_at = now() where id = o.id;
    insert into everwake.order_events (tenant_id, order_id, status, by_role, by_user, note)
    values (o.tenant_id, o.id, 'payment_paid', 'staff', everwake.current_user_id(), 'marked paid by the team');
  else
    raise exception 'action is cash or mark_paid';
  end if;
  update everwake.conversations
     set needs_attention = false, attention_reason = null
   where tenant_id = o.tenant_id and wa_id = o.wa_id and attention_reason like '%' || o.order_no || '%';
  return jsonb_build_object('id', o.id, 'action', p_action, 'notified', v_sent);
end $$;
