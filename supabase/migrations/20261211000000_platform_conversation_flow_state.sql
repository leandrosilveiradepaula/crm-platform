-- Fluxos de atendimento: where each conversation is in the organization's
-- flow (who wrote, current step, answers recorded by the assistant). Written
-- only by the server (admin client); the table's existing RLS and grants stay
-- as they are. Bounded so a runaway state cannot grow the row.
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS flow_state jsonb;
ALTER TABLE public.omnichannel_conversations DROP CONSTRAINT IF EXISTS omnichannel_conversations_flow_state_check;
ALTER TABLE public.omnichannel_conversations
    ADD CONSTRAINT omnichannel_conversations_flow_state_check
    CHECK (flow_state IS NULL OR (jsonb_typeof(flow_state) = 'object' AND pg_column_size(flow_state) <= 65536));
