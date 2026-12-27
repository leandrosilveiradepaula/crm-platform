-- Rooms of each unit (the list lives in the scheduling settings). A session at the clinic takes a room for
-- its whole time; the agenda only offers a time while a room is free.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS room_id text;
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_room_id_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_room_id_check CHECK (room_id IS NULL OR char_length(room_id) BETWEEN 1 AND 40);
ALTER TABLE public.appointment_series ADD COLUMN IF NOT EXISTS room_id text;
ALTER TABLE public.appointment_series DROP CONSTRAINT IF EXISTS appointment_series_room_id_check;
ALTER TABLE public.appointment_series ADD CONSTRAINT appointment_series_room_id_check CHECK (room_id IS NULL OR char_length(room_id) BETWEEN 1 AND 40);

-- Two confirmed sessions never start together in the same room (the booking also checks the overlap).
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_confirmed_room_slot
  ON public.appointments USING btree (organization_id, room_id, starts_at) WHERE status = 'confirmed' AND room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_org_room_starts
  ON public.appointments USING btree (organization_id, room_id, starts_at) WHERE room_id IS NOT NULL;
COMMENT ON COLUMN public.appointments.room_id IS 'Sala usada (id em rooms das configurações da agenda); vazio quando não precisou de sala.';
