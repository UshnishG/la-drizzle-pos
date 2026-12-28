-- Run only against a disposable PostgreSQL/Supabase database after applying the
-- base and POS migrations, as the database owner. Everything is rolled back.
BEGIN;
DO $$
DECLARE staff uuid; staff_code text; device uuid; kitchen uuid; bar uuid; session_data jsonb;
 staff_session uuid; kitchen_session jsonb; bar_session jsonb; menu_food uuid; menu_drink uuid;
 table_id uuid; oid uuid; kot uuid; bot uuid; count_rows int; blocked boolean;
BEGIN
 INSERT INTO public.staff_members(full_name) VALUES('Smoke Test Staff') RETURNING id,staff_members.staff_code INTO staff,staff_code;
 IF staff_code !~ '^S[0-9]{2,}$' THEN RAISE EXCEPTION 'Staff code not generated'; END IF;
 INSERT INTO public.pos_devices(name,station) VALUES('Smoke Test POS','staff') RETURNING id INTO device;
 INSERT INTO public.pos_devices(name,station) VALUES('Smoke Test Kitchen','kitchen') RETURNING id INTO kitchen;
 INSERT INTO public.pos_devices(name,station) VALUES('Smoke Test Bar','bar') RETURNING id INTO bar;
 INSERT INTO pos_private.device_credentials(device_id,token_hash) VALUES
  (device,sha256(convert_to('test-pos','UTF8'))),(kitchen,sha256(convert_to('test-kitchen','UTF8'))),(bar,sha256(convert_to('test-bar','UTF8')));
 session_data:=public.pos_start_session(device,'test-pos',staff_code);
 staff_session:=(session_data->>'session_id')::uuid;
 IF public.pos_verify_session(staff_session,session_data->>'session_token') IS DISTINCT FROM staff_session THEN RAISE EXCEPTION 'Staff session verification failed'; END IF;
 IF public.pos_verify_session(staff_session,'wrong-token') IS NOT NULL THEN RAISE EXCEPTION 'Invalid token accepted'; END IF;
 kitchen_session:=public.pos_start_session(kitchen,'test-kitchen');
 bar_session:=public.pos_start_session(bar,'test-bar');
 INSERT INTO public.tables(number) VALUES((SELECT coalesce(max(number),0)+1 FROM public.tables)) RETURNING id INTO table_id;
 INSERT INTO public.menu_items(name,category,price,station) VALUES('Test Food','Test',100,'kitchen') RETURNING id INTO menu_food;
 INSERT INTO public.menu_items(name,category,price,station) VALUES('Test Drink','Test',150,'bar') RETURNING id INTO menu_drink;
 INSERT INTO public.orders(table_id,session_id,subtotal,total) VALUES(table_id,staff_session,250,250) RETURNING id INTO oid;
 INSERT INTO public.order_items(order_id,menu_item_id,quantity) VALUES(oid,menu_food,1),(oid,menu_drink,1);
 SELECT id INTO STRICT kot FROM public.preparation_tickets WHERE order_id=oid AND ticket_type='KOT';
 SELECT id INTO STRICT bot FROM public.preparation_tickets WHERE order_id=oid AND ticket_type='BOT';
 IF (SELECT staff_code_snapshot FROM public.orders WHERE id=oid) IS DISTINCT FROM staff_code THEN RAISE EXCEPTION 'Missing staff attribution'; END IF;
 blocked:=false;
 BEGIN
  PERFORM public.pos_set_ticket_status((bar_session->>'session_id')::uuid,bar_session->>'session_token',kot,'ready');
 EXCEPTION WHEN OTHERS THEN blocked:=true;
 END;
 IF NOT blocked THEN RAISE EXCEPTION 'Bar terminal could update a kitchen ticket'; END IF;
 PERFORM public.pos_set_ticket_status((kitchen_session->>'session_id')::uuid,kitchen_session->>'session_token',kot,'ready');
 PERFORM public.pos_set_ticket_status((bar_session->>'session_id')::uuid,bar_session->>'session_token',bot,'ready');
 SELECT count(*) INTO count_rows FROM public.order_ready_notifications WHERE ticket_id IN (kot,bot) AND recipient_staff_id=staff;
 IF count_rows<>2 THEN RAISE EXCEPTION 'Expected two readiness notifications, got %',count_rows; END IF;
 PERFORM set_config('app.pos_actor_session','',true);
 UPDATE public.staff_members SET status='inactive' WHERE id=staff;
 IF public.pos_verify_session(staff_session,session_data->>'session_token') IS NOT NULL THEN RAISE EXCEPTION 'Inactive staff session still active'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pos_audit_log WHERE entity='orders' AND entity_id=oid::text) THEN RAISE EXCEPTION 'Order audit missing'; END IF;
 IF has_table_privilege('anon','public.invoices','SELECT') THEN RAISE EXCEPTION 'Anonymous invoices exposed'; END IF;
 IF has_function_privilege('authenticated','public.pos_start_session(uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Start session RPC exposed to browser'; END IF;
 RAISE NOTICE 'POS schema smoke test passed';
END $$;
ROLLBACK;
