BEGIN;

-- LGPD request of the financial guardian: erases their data (name, CPF, phone, e-mail, consent) while the
-- patient, consultations and financial records stay. Admin or manager only; safe to repeat.
CREATE FUNCTION public.erase_patient_financial_guardian(p_org uuid, p_lead uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor AND organization_id = p_org
        AND status = 'active' AND role IN ('admin', 'manager')) THEN
        RAISE EXCEPTION 'FINANCIAL_GUARDIAN_ERASURE_ACTOR_NOT_ALLOWED';
    END IF;
    DELETE FROM public.patient_financial_guardians WHERE organization_id = p_org AND lead_id = p_lead;
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.erase_patient_financial_guardian(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erase_patient_financial_guardian(uuid, uuid, uuid) TO service_role;

COMMIT;
