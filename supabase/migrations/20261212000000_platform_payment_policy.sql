-- Pagamento: how each patient pays (record field), the payment of the first
-- appointment when the clinic asks for it in advance, and whether a
-- cancellation was charged. No gateway: the team marks what was paid. Only the
-- server writes these columns; existing RLS and grants stay as they are.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_payment_method_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_payment_method_check
    CHECK (payment_method IS NULL OR char_length(payment_method) <= 60);

ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS payment_status text;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS payment_due_at timestamptz;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS paid_by uuid;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS cancel_charged boolean;
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_payment_status_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_payment_status_check
    CHECK (payment_status IS NULL OR payment_status = ANY (ARRAY['pending'::text, 'paid'::text]));
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_paid_by_fkey;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_paid_by_fkey
    FOREIGN KEY (paid_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS appointments_payment_due_idx
    ON public.appointments (payment_due_at) WHERE payment_status = 'pending';
