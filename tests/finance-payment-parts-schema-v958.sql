-- Isolated PostgreSQL CI fixture (no production connection or user data).
CREATE SCHEMA auth;
CREATE ROLE authenticated NOLOGIN;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE TABLE public.finance_transactions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,
 transaction_date date NOT NULL DEFAULT current_date,merchant text NOT NULL,
 total_amount numeric(12,2) NOT NULL CHECK(total_amount>=0),currency text NOT NULL DEFAULT 'EUR',
 payment_method text,transaction_type text NOT NULL DEFAULT 'expense',category text,
 booking_status text NOT NULL DEFAULT 'booked' CHECK(booking_status IN('booked','pending','not_visible')),
 bank_reference text,bank_booking_date date,UNIQUE(id,user_id)
);
CREATE TABLE public.finance_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,transaction_id uuid NOT NULL,
 item_name text NOT NULL,total_price numeric(12,2) NOT NULL CHECK(total_price>=0),
 discount_amount numeric(12,2) DEFAULT 0,deposit_amount numeric(12,2) DEFAULT 0,deposit_return_amount numeric(12,2) DEFAULT 0,
 FOREIGN KEY(transaction_id,user_id) REFERENCES public.finance_transactions(id,user_id) ON DELETE CASCADE
);
ALTER TABLE public.finance_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_tx ON public.finance_transactions FOR ALL TO authenticated USING(auth.uid()=user_id) WITH CHECK(auth.uid()=user_id);
CREATE POLICY owner_item ON public.finance_items FOR ALL TO authenticated USING(auth.uid()=user_id) WITH CHECK(auth.uid()=user_id);
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.finance_transactions,public.finance_items TO authenticated;
