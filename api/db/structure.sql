SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: enforce_brand_category_compliance(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_brand_category_compliance() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  category_slug text;
BEGIN
  SELECT slug INTO category_slug
  FROM brand_categories
  WHERE id = NEW.brand_category_id;

  IF category_slug IN ('beer', 'wine', 'liquor', 'tobacco') AND NEW.age_gate_21 IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'brands in regulated category (%) must have age_gate_21 = true', category_slug
      USING ERRCODE = '23514';
  END IF;

  IF category_slug = 'tobacco' AND (
    NEW.is_tobacco_corporate_only IS DISTINCT FROM TRUE OR
    NEW.logo_media_asset_id IS NOT NULL OR
    NEW.hero_media_asset_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'tobacco brands must have is_tobacco_corporate_only = true and no media assets'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: enforce_promotion_brand_not_tobacco(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_promotion_brand_not_tobacco() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  category_id bigint;
  category_slug text;
  corporate_only boolean;
BEGIN
  SELECT brand_category_id, is_tobacco_corporate_only
    INTO category_id, corporate_only
    FROM public.brands
   WHERE id = NEW.brand_id
     FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW; -- the brand_id foreign key reports a missing brand
  END IF;

  SELECT slug INTO category_slug FROM public.brand_categories WHERE id = category_id FOR KEY SHARE;

  IF category_slug IS NULL OR category_slug = 'tobacco' OR corporate_only IS NOT FALSE THEN
    RAISE EXCEPTION 'promotion_brands cannot reference a tobacco brand'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: enforce_reward_item_brand_not_tobacco(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_reward_item_brand_not_tobacco() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  category_id bigint;
  category_slug text;
  corporate_only boolean;
BEGIN
  IF NEW.brand_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT brand_category_id, is_tobacco_corporate_only
    INTO category_id, corporate_only
    FROM public.brands
   WHERE id = NEW.brand_id
     FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW; -- the brand_id foreign key reports a missing brand
  END IF;

  SELECT slug INTO category_slug FROM public.brand_categories WHERE id = category_id FOR KEY SHARE;

  IF category_slug IS NULL OR category_slug = 'tobacco' OR corporate_only IS NOT FALSE THEN
    RAISE EXCEPTION 'reward_items cannot reference a tobacco brand'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: enforce_reward_qr_batch_brand_not_tobacco(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_reward_qr_batch_brand_not_tobacco() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  category_id bigint;
  category_slug text;
  corporate_only boolean;
BEGIN
  -- Lock the brand row FOR SHARE and its category row FOR KEY SHARE until this transaction
  -- ends. A concurrent brand move (row lock on the brand) or a category slug change (a slug
  -- UPDATE takes FOR UPDATE because slug has a unique index) either waits and then sees this
  -- batch, or commits first and this read returns its new values. FOR KEY SHARE on the
  -- category lets ordinary category edits (name, sort order: FOR NO KEY UPDATE) through, so
  -- a loader that updates brand_categories before brands can't deadlock with this insert.
  -- The two rows are read separately on purpose: a single locking JOIN re-checked after a
  -- concurrent brand update can return no row at all (the join no longer matches).
  -- Every function here pins search_path and names public.<table>, so a session's temp
  -- table can't shadow the table a guard reads.
  SELECT brand_category_id, is_tobacco_corporate_only
    INTO category_id, corporate_only
    FROM public.brands
   WHERE id = NEW.brand_id
     FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW; -- the brand_id foreign key reports a missing brand
  END IF;

  SELECT slug INTO category_slug FROM public.brand_categories WHERE id = category_id FOR KEY SHARE;

  IF category_slug IS NULL OR category_slug = 'tobacco' OR corporate_only IS NOT FALSE THEN
    RAISE EXCEPTION 'reward_qr_batches cannot reference a tobacco brand'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: enforce_staff_owner_assignment_scope(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_staff_owner_assignment_scope() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF (NEW.branch_id IS NOT NULL OR NEW.pickup_store_id IS NOT NULL)
     AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.id = NEW.staff_role_id AND r.is_owner) THEN
    RAISE EXCEPTION 'The Owner role can only be assigned with all-scope' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: guard_reward_category(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_reward_category() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.system THEN
      RAISE EXCEPTION 'reward_categories: Prize drawings (the system category) cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.slug IS DISTINCT FROM OLD.slug OR NEW.system IS DISTINCT FROM OLD.system THEN
    RAISE EXCEPTION 'reward_categories: a category''s slug and system flag never change';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: guard_reward_item_category(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_reward_item_category() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM reward_categories WHERE id = NEW.reward_category_id AND system) THEN
    RAISE EXCEPTION 'reward_item_categories: Prize drawings is never an extra category';
  END IF;
  IF EXISTS (SELECT 1 FROM reward_items WHERE id = NEW.reward_item_id AND kind = 'raffle') THEN
    RAISE EXCEPTION 'reward_item_categories: a prize drawing has no extra categories';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_audit_logs_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_audit_logs_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % operations are forbidden', TG_OP;
END;
$$;


--
-- Name: prevent_platform_environment_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_platform_environment_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.platform_environment IS DISTINCT FROM OLD.platform_environment THEN
    RAISE EXCEPTION 'platform_runtime_markers.platform_environment is immutable';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_promotion_brand_tobacco_reclassification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_promotion_brand_tobacco_reclassification() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  category_slug text;
BEGIN
  SELECT slug INTO category_slug FROM public.brand_categories WHERE id = NEW.brand_category_id FOR KEY SHARE;

  IF (category_slug = 'tobacco' OR NEW.is_tobacco_corporate_only IS TRUE)
     AND EXISTS (SELECT 1 FROM public.promotion_brands WHERE brand_id = NEW.id) THEN
    RAISE EXCEPTION 'brand % is referenced by promotion_brands and cannot be reclassified as tobacco', NEW.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_promotion_category_tobacco_reclassification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_promotion_category_tobacco_reclassification() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.slug = 'tobacco' AND OLD.slug IS DISTINCT FROM 'tobacco' AND EXISTS (
    SELECT 1 FROM public.promotion_brands AS link
    JOIN public.brands AS brand ON brand.id = link.brand_id
    WHERE brand.brand_category_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'brand category % holds brands referenced by promotion_brands and cannot become tobacco', NEW.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_protected_platform_marker_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_protected_platform_marker_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.platform_environment IN ('preview', 'production') THEN
    RAISE EXCEPTION 'platform_runtime_markers row for % cannot be deleted', OLD.platform_environment;
  END IF;
  RETURN OLD;
END;
$$;


--
-- Name: prevent_protected_platform_marker_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_protected_platform_marker_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM platform_runtime_markers
    WHERE platform_environment IN ('preview', 'production')
  ) THEN
    RAISE EXCEPTION 'platform_runtime_markers cannot be truncated when protected environment marker exists';
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: prevent_reward_item_brand_tobacco_reclassification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_reward_item_brand_tobacco_reclassification() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  category_slug text;
BEGIN
  SELECT slug INTO category_slug FROM public.brand_categories WHERE id = NEW.brand_category_id FOR KEY SHARE;

  IF (category_slug = 'tobacco' OR NEW.is_tobacco_corporate_only IS TRUE)
     AND EXISTS (SELECT 1 FROM public.reward_items WHERE brand_id = NEW.id) THEN
    RAISE EXCEPTION 'brand % is referenced by reward_items and cannot be reclassified as tobacco', NEW.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_reward_item_category_tobacco_reclassification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_reward_item_category_tobacco_reclassification() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.slug = 'tobacco' AND OLD.slug IS DISTINCT FROM 'tobacco' AND EXISTS (
    SELECT 1 FROM public.reward_items AS item
    JOIN public.brands AS brand ON brand.id = item.brand_id
    WHERE brand.brand_category_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'brand category % holds brands referenced by reward_items and cannot become tobacco', NEW.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_reward_qr_brand_tobacco_reclassification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_reward_qr_brand_tobacco_reclassification() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  category_slug text;
BEGIN
  -- FOR KEY SHARE on the target category conflicts with a concurrent slug change of that
  -- category (FOR UPDATE), so this move and a rename to tobacco
  -- (prevent_reward_qr_category_tobacco_reclassification) are serialized: whichever commits
  -- second sees the other's change and is refused. Non-slug category edits don't block.
  SELECT slug INTO category_slug FROM public.brand_categories WHERE id = NEW.brand_category_id FOR KEY SHARE;

  IF (category_slug = 'tobacco' OR NEW.is_tobacco_corporate_only IS TRUE)
     AND EXISTS (SELECT 1 FROM public.reward_qr_batches WHERE brand_id = NEW.id) THEN
    RAISE EXCEPTION 'brand % is referenced by reward_qr_batches and cannot be reclassified as tobacco', NEW.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_reward_qr_category_tobacco_reclassification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_reward_qr_category_tobacco_reclassification() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.slug = 'tobacco' AND OLD.slug IS DISTINCT FROM 'tobacco' AND EXISTS (
    SELECT 1 FROM public.reward_qr_batches AS batch
    JOIN public.brands AS brand ON brand.id = batch.brand_id
    WHERE brand.brand_category_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'brand category % holds brands referenced by reward_qr_batches and cannot become tobacco', NEW.id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_staff_owner_role_permissions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_staff_owner_role_permissions() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.id = NEW.staff_role_id AND r.is_owner) THEN
    RAISE EXCEPTION 'The Owner role holds no permission rows' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_staff_role_identity_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_staff_role_identity_change() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    RAISE EXCEPTION 'staff_roles.slug is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.built_in IS DISTINCT FROM OLD.built_in OR NEW.is_owner IS DISTINCT FROM OLD.is_owner THEN
    RAISE EXCEPTION 'staff_roles.built_in and is_owner are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_consent_events(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_consent_events() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  marker_env text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'consent_events is append-only; UPDATE operations are forbidden';
  END IF;

  SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;

  IF current_setting('ambros.consent_events_purge', true) = 'on'
     AND marker_env IN ('preview', 'development', 'test') THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'consent_events is append-only; % operations are forbidden (platform_environment=%)',
    TG_OP, COALESCE(marker_env, 'unset');
END;
$$;


--
-- Name: protect_inquiry_notes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_inquiry_notes() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  marker_env text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.author_staff_user_id IS NOT NULL AND NEW.author_staff_user_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.staff_users WHERE id = OLD.author_staff_user_id)
       AND NEW.id = OLD.id AND NEW.inquiry_id = OLD.inquiry_id AND NEW.body = OLD.body
       AND NEW.source = OLD.source AND NEW.created_at = OLD.created_at THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'inquiry notes cannot be changed once added';
  END IF;

  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.inquiries WHERE id = OLD.inquiry_id) THEN
    RETURN OLD;
  END IF;

IF TG_OP = 'DELETE' AND current_setting('ambros.inquiry_retention', true) = 'on'
   AND EXISTS (SELECT 1 FROM public.inquiries WHERE id = OLD.inquiry_id AND anonymized_at IS NOT NULL) THEN
  RETURN OLD;
END IF;

  SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;
  IF current_setting('ambros.inquiry_notes_purge', true) = 'on'
     AND marker_env IN ('preview', 'development', 'test') THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'inquiry notes are append-only; % operations are forbidden (platform_environment=%)',
    TG_OP, COALESCE(marker_env, 'unset');
END;
$$;


--
-- Name: protect_reward_ledger_entries(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_reward_ledger_entries() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  marker_env text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'reward_ledger_entries is append-only; UPDATE operations are forbidden';
  END IF;

  SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;

  IF current_setting('ambros.reward_ledger_purge', true) = 'on'
     AND marker_env IN ('preview', 'development', 'test') THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'reward_ledger_entries is append-only; % operations are forbidden (platform_environment=%)',
    TG_OP, COALESCE(marker_env, 'unset');
END;
$$;


--
-- Name: protect_reward_qr_code_claims(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_reward_qr_code_claims() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  marker_env text;
BEGIN
  IF NEW.code_hmac_hash IS DISTINCT FROM OLD.code_hmac_hash
     OR NEW.reward_qr_batch_id IS DISTINCT FROM OLD.reward_qr_batch_id
     OR NEW.serial IS DISTINCT FROM OLD.serial THEN
    RAISE EXCEPTION 'reward_qr_codes identity columns are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.claimed_at IS NULL
     OR (NEW.claimed_at IS NOT DISTINCT FROM OLD.claimed_at
         AND NEW.claimed_by_consumer_id IS NOT DISTINCT FROM OLD.claimed_by_consumer_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.claimed_at IS NULL AND NEW.claimed_by_consumer_id IS NULL THEN
    SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;
    IF current_setting('ambros.reward_ledger_purge', true) = 'on'
       AND marker_env IN ('preview', 'development', 'test') THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.claimed_at IS NOT DISTINCT FROM OLD.claimed_at
        AND NEW.claimed_by_consumer_id IS NULL
        AND OLD.claimed_by_consumer_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.consumer_accounts WHERE id = OLD.claimed_by_consumer_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'a claimed reward_qr_code cannot be unclaimed or reassigned'
    USING ERRCODE = '23514';
END;
$$;


--
-- Name: sync_reward_item_also_in(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_reward_item_also_in() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- New code writes the join rows itself (RewardItem#write_also_in_links).
  IF COALESCE(current_setting('ambros.also_in_written', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  DELETE FROM reward_item_categories AS link
  WHERE link.reward_item_id = NEW.id
    AND NOT EXISTS (
      SELECT 1 FROM reward_categories AS c
      WHERE c.id = link.reward_category_id AND c.slug = ANY (NEW.also_in_categories)
        AND c.id IS DISTINCT FROM NEW.category_id
    );
  IF NEW.kind <> 'raffle' THEN
    INSERT INTO reward_item_categories (reward_item_id, reward_category_id, created_at)
    SELECT NEW.id, c.id, now() FROM reward_categories AS c
    WHERE c.slug = ANY (NEW.also_in_categories) AND c.id IS DISTINCT FROM NEW.category_id AND NOT c.system
    ON CONFLICT (reward_item_id, reward_category_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: sync_reward_item_category(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_reward_item_category() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Old code writes only the string: find its category. New code writes category_id: the
  -- string follows it, so the two never disagree.
  IF NEW.category_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.category IS DISTINCT FROM OLD.category
         AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id) THEN
    NEW.category_id := (SELECT id FROM reward_categories WHERE slug = NEW.category);
  END IF;
  IF NEW.category_id IS NOT NULL THEN
    NEW.category := COALESCE((SELECT slug FROM reward_categories WHERE id = NEW.category_id), NEW.category);
  END IF;
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: announcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcements (
    id bigint NOT NULL,
    title character varying NOT NULL,
    body text NOT NULL,
    cta_label character varying,
    cta_url character varying,
    branch_id bigint,
    timezone character varying DEFAULT 'Pacific/Guam'::character varying NOT NULL,
    starts_at timestamp(6) without time zone NOT NULL,
    ends_at timestamp(6) without time zone,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT announcements_ends_after_starts CHECK (((ends_at IS NULL) OR (ends_at > starts_at)))
);


--
-- Name: announcements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.announcements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: announcements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.announcements_id_seq OWNED BY public.announcements.id;


--
-- Name: application_form_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.application_form_templates (
    id bigint NOT NULL,
    branch_id bigint,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    description text,
    fields_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: application_form_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.application_form_templates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: application_form_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.application_form_templates_id_seq OWNED BY public.application_form_templates.id;


--
-- Name: ar_internal_metadata; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ar_internal_metadata (
    key character varying NOT NULL,
    value character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id bigint NOT NULL,
    actor_staff_user_id bigint,
    actor_role character varying NOT NULL,
    action character varying NOT NULL,
    target_type character varying NOT NULL,
    target_id character varying NOT NULL,
    metadata_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    request_id character varying,
    created_at timestamp(6) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.audit_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.audit_logs_id_seq OWNED BY public.audit_logs.id;


--
-- Name: branches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branches (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    territory_code character varying NOT NULL,
    timezone character varying NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    address character varying,
    map_url character varying,
    phone character varying,
    contact_email character varying,
    hours_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    external_consumer_url character varying,
    external_consumer_label character varying,
    crest_media_id bigint,
    hero_media_id bigint,
    description text,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: branches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.branches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: branches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.branches_id_seq OWNED BY public.branches.id;


--
-- Name: brand_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_categories (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    description text,
    regulated_category boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT brand_categories_non_negative_sort_order CHECK ((sort_order >= 0)),
    CONSTRAINT brand_categories_regulated_slugs_locked CHECK ((regulated_category = ((slug)::text = ANY ((ARRAY['beer'::character varying, 'wine'::character varying, 'liquor'::character varying, 'tobacco'::character varying])::text[])))),
    CONSTRAINT brand_categories_valid_slug CHECK (((slug)::text = ANY ((ARRAY['beer'::character varying, 'wine'::character varying, 'liquor'::character varying, 'non-alcoholic'::character varying, 'sweets-snacks'::character varying, 'tobacco'::character varying, 'specialty-other'::character varying])::text[])))
);


--
-- Name: brand_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.brand_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: brand_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.brand_categories_id_seq OWNED BY public.brand_categories.id;


--
-- Name: brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brands (
    id bigint NOT NULL,
    brand_category_id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    supplier_name character varying,
    brand_family_id character varying,
    summary text,
    tasting_notes text,
    age_gate_21 boolean DEFAULT true NOT NULL,
    is_tobacco_corporate_only boolean DEFAULT false NOT NULL,
    logo_media_asset_id bigint,
    hero_media_asset_id bigint,
    new_until date,
    territory_slugs jsonb DEFAULT '[]'::jsonb NOT NULL,
    service_market_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    external_url character varying,
    featured boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    is_sample boolean DEFAULT false NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT brands_non_negative_sort_order CHECK ((sort_order >= 0)),
    CONSTRAINT brands_service_market_ids_is_array CHECK ((jsonb_typeof(service_market_ids) = 'array'::text)),
    CONSTRAINT brands_territory_slugs_is_array CHECK ((jsonb_typeof(territory_slugs) = 'array'::text)),
    CONSTRAINT brands_tobacco_corporate_compliance CHECK (((NOT is_tobacco_corporate_only) OR ((age_gate_21 = true) AND (logo_media_asset_id IS NULL) AND (hero_media_asset_id IS NULL))))
);


--
-- Name: brands_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.brands_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: brands_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.brands_id_seq OWNED BY public.brands.id;


--
-- Name: community_initiatives; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.community_initiatives (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    title character varying NOT NULL,
    metric_highlight character varying,
    body text NOT NULL,
    media_id bigint,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: community_initiatives_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.community_initiatives_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: community_initiatives_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.community_initiatives_id_seq OWNED BY public.community_initiatives.id;


--
-- Name: consent_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consent_events (
    id bigint NOT NULL,
    channel character varying NOT NULL,
    action character varying NOT NULL,
    source character varying NOT NULL,
    contact_hmac character varying NOT NULL,
    consumer_account_id bigint,
    consent_text_version character varying,
    consent_text text,
    consent_text_sha256 character varying,
    inbound_keyword character varying,
    occurred_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT consent_events_opt_in_has_wording CHECK ((((action)::text <> 'opt_in'::text) OR ((consent_text_version IS NOT NULL) AND (consent_text IS NOT NULL) AND (consent_text_sha256 IS NOT NULL)))),
    CONSTRAINT consent_events_opt_in_wording_not_blank CHECK ((((action)::text <> 'opt_in'::text) OR ((char_length(btrim((consent_text_version)::text)) > 0) AND (char_length(btrim(consent_text)) > 0) AND ((consent_text_sha256)::text ~ '^[0-9a-f]{64}$'::text)))),
    CONSTRAINT consent_events_valid_action CHECK (((action)::text = ANY ((ARRAY['opt_in'::character varying, 'opt_out'::character varying])::text[]))),
    CONSTRAINT consent_events_valid_channel CHECK (((channel)::text = ANY ((ARRAY['email'::character varying, 'sms'::character varying])::text[]))),
    CONSTRAINT consent_events_valid_source CHECK (((source)::text = ANY ((ARRAY['signup'::character varying, 'preferences'::character varying, 'unsubscribe_link'::character varying, 'staff'::character varying, 'import'::character varying, 'keyword'::character varying, 'bounce'::character varying, 'complaint'::character varying, 'legacy_import'::character varying])::text[])))
);


--
-- Name: consent_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consent_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consent_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consent_events_id_seq OWNED BY public.consent_events.id;


--
-- Name: consumer_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consumer_accounts (
    id bigint NOT NULL,
    public_reference character varying NOT NULL,
    phone_e164 text,
    email text,
    status character varying DEFAULT 'pending_verification'::character varying NOT NULL,
    age_verified_at timestamp(6) without time zone NOT NULL,
    age_verification_method character varying DEFAULT 'self_attested_dob'::character varying NOT NULL,
    phone_verified_at timestamp(6) without time zone,
    exclusion_attested_at timestamp(6) without time zone NOT NULL,
    residency_attested_at timestamp(6) without time zone NOT NULL,
    sms_marketing_opt_in boolean DEFAULT false NOT NULL,
    sms_consent_at timestamp(6) without time zone,
    closed_at timestamp(6) without time zone,
    anonymized_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    suspended_at timestamp(6) without time zone,
    suspended_reason text,
    suspended_by_staff_user_id bigint,
    reopened_at timestamp(6) without time zone,
    email_marketing_opt_in boolean DEFAULT false NOT NULL,
    email_consent_at timestamp(6) without time zone,
    email_verified_at timestamp(6) without time zone,
    sms_consent_version character varying,
    email_consent_version character varying,
    email_digest character varying,
    CONSTRAINT consumer_accounts_active_requires_verified_contact CHECK ((((status)::text <> 'active'::text) OR (phone_verified_at IS NOT NULL) OR (email_verified_at IS NOT NULL))),
    CONSTRAINT consumer_accounts_closed_is_anonymized CHECK ((((status)::text <> 'closed'::text) OR ((phone_e164 IS NULL) AND (email IS NULL) AND (closed_at IS NOT NULL) AND (anonymized_at IS NOT NULL) AND (sms_marketing_opt_in = false) AND (email_marketing_opt_in = false)))),
    CONSTRAINT consumer_accounts_email_digest_matches_email CHECK (((email IS NULL) = (email_digest IS NULL))),
    CONSTRAINT consumer_accounts_email_opt_in_requires_consent_at CHECK (((email_marketing_opt_in = false) OR (email_consent_at IS NOT NULL))),
    CONSTRAINT consumer_accounts_open_requires_contact CHECK ((((status)::text = 'closed'::text) OR (phone_e164 IS NOT NULL) OR (email IS NOT NULL))),
    CONSTRAINT consumer_accounts_sms_opt_in_requires_consent_at CHECK (((sms_marketing_opt_in = false) OR (sms_consent_at IS NOT NULL))),
    CONSTRAINT consumer_accounts_suspension_shape CHECK (
CASE
    WHEN ((status)::text = 'suspended'::text) THEN ((suspended_at IS NOT NULL) AND ((phone_verified_at IS NOT NULL) OR (email_verified_at IS NOT NULL)) AND (suspended_reason IS NOT NULL) AND ((char_length(btrim(suspended_reason)) >= 1) AND (char_length(btrim(suspended_reason)) <= 300)))
    ELSE ((suspended_at IS NULL) AND (suspended_reason IS NULL) AND (suspended_by_staff_user_id IS NULL))
END),
    CONSTRAINT consumer_accounts_valid_age_verification_method CHECK (((age_verification_method)::text = 'self_attested_dob'::text)),
    CONSTRAINT consumer_accounts_valid_status CHECK (((status)::text = ANY ((ARRAY['pending_verification'::character varying, 'active'::character varying, 'suspended'::character varying, 'closed'::character varying])::text[])))
);


--
-- Name: consumer_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consumer_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consumer_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consumer_accounts_id_seq OWNED BY public.consumer_accounts.id;


--
-- Name: consumer_email_guards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consumer_email_guards (
    id bigint NOT NULL,
    email_digest character varying NOT NULL,
    otp_request_times timestamp(6) without time zone[] DEFAULT '{}'::timestamp without time zone[] NOT NULL,
    failed_attempt_times timestamp(6) without time zone[] DEFAULT '{}'::timestamp without time zone[] NOT NULL,
    locked_until timestamp(6) without time zone,
    last_verified_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT consumer_email_guards_window_sizes CHECK (((cardinality(otp_request_times) <= 10) AND (cardinality(failed_attempt_times) <= 5)))
);


--
-- Name: consumer_email_guards_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consumer_email_guards_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consumer_email_guards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consumer_email_guards_id_seq OWNED BY public.consumer_email_guards.id;


--
-- Name: consumer_otp_challenges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consumer_otp_challenges (
    id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    phone_e164 text,
    purpose character varying NOT NULL,
    delivery_mode character varying NOT NULL,
    code_hash character varying NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    consumed_at timestamp(6) without time zone,
    verified_at timestamp(6) without time zone,
    delivery_failed_at timestamp(6) without time zone,
    requested_ip_hash character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    channel character varying DEFAULT 'phone'::character varying NOT NULL,
    email_digest character varying,
    import_signup text,
    CONSTRAINT consumer_otp_challenges_attempts_range CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT consumer_otp_challenges_channel_contact CHECK (((((channel)::text = 'phone'::text) AND (phone_e164 IS NOT NULL) AND (email_digest IS NULL) AND ((delivery_mode)::text = ANY ((ARRAY['sandbox'::character varying, 'sms'::character varying])::text[]))) OR (((channel)::text = 'email'::text) AND (phone_e164 IS NULL) AND (email_digest IS NOT NULL) AND ((delivery_mode)::text = 'email'::text)))),
    CONSTRAINT consumer_otp_challenges_failed_delivery_is_unusable CHECK (((delivery_failed_at IS NULL) OR ((consumed_at IS NOT NULL) AND (verified_at IS NULL)))),
    CONSTRAINT consumer_otp_challenges_valid_delivery_mode CHECK (((delivery_mode)::text = ANY ((ARRAY['sandbox'::character varying, 'sms'::character varying, 'email'::character varying])::text[]))),
    CONSTRAINT consumer_otp_challenges_valid_purpose CHECK (((purpose)::text = ANY ((ARRAY['signup'::character varying, 'sign_in'::character varying])::text[]))),
    CONSTRAINT consumer_otp_challenges_verified_is_consumed CHECK (((verified_at IS NULL) OR (consumed_at IS NOT NULL)))
);


--
-- Name: consumer_otp_challenges_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consumer_otp_challenges_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consumer_otp_challenges_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consumer_otp_challenges_id_seq OWNED BY public.consumer_otp_challenges.id;


--
-- Name: consumer_phone_guards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consumer_phone_guards (
    id bigint NOT NULL,
    phone_digest character varying NOT NULL,
    otp_request_times timestamp(6) without time zone[] DEFAULT '{}'::timestamp without time zone[] NOT NULL,
    failed_attempt_times timestamp(6) without time zone[] DEFAULT '{}'::timestamp without time zone[] NOT NULL,
    locked_until timestamp(6) without time zone,
    last_verified_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT consumer_phone_guards_window_sizes CHECK (((cardinality(otp_request_times) <= 50) AND (cardinality(failed_attempt_times) <= 5)))
);


--
-- Name: consumer_phone_guards_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consumer_phone_guards_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consumer_phone_guards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consumer_phone_guards_id_seq OWNED BY public.consumer_phone_guards.id;


--
-- Name: consumer_refresh_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consumer_refresh_tokens (
    id bigint NOT NULL,
    consumer_session_id bigint NOT NULL,
    token_digest character varying NOT NULL,
    generation integer NOT NULL,
    superseded_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: consumer_refresh_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consumer_refresh_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consumer_refresh_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consumer_refresh_tokens_id_seq OWNED BY public.consumer_refresh_tokens.id;


--
-- Name: consumer_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consumer_sessions (
    id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    public_id character varying NOT NULL,
    refresh_expires_at timestamp(6) without time zone NOT NULL,
    absolute_expires_at timestamp(6) without time zone NOT NULL,
    last_refreshed_at timestamp(6) without time zone,
    revoked_at timestamp(6) without time zone,
    revoked_reason character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT consumer_sessions_absolute_lifetime_max_90_days CHECK ((absolute_expires_at <= (created_at + '90 days'::interval))),
    CONSTRAINT consumer_sessions_refresh_within_absolute_lifetime CHECK ((refresh_expires_at <= absolute_expires_at))
);


--
-- Name: consumer_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.consumer_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: consumer_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.consumer_sessions_id_seq OWNED BY public.consumer_sessions.id;


--
-- Name: contact_desks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contact_desks (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    branch_id bigint NOT NULL,
    brand_category_slugs character varying[] DEFAULT '{}'::character varying[] NOT NULL,
    description text,
    hours_text character varying,
    phone character varying,
    whatsapp_e164 character varying,
    email character varying,
    uses_main_line boolean DEFAULT false NOT NULL,
    display_contact_name text,
    "position" integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    is_demo_placeholder boolean DEFAULT false NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT contact_desks_position_non_negative CHECK (("position" >= 0)),
    CONSTRAINT contact_desks_whatsapp_e164_format CHECK (((whatsapp_e164 IS NULL) OR ((whatsapp_e164)::text ~ '^\+[1-9][0-9]{6,14}$'::text)))
);


--
-- Name: contact_desks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.contact_desks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: contact_desks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.contact_desks_id_seq OWNED BY public.contact_desks.id;


--
-- Name: curated_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.curated_events (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    title character varying NOT NULL,
    site_scope character varying DEFAULT 'ambros'::character varying NOT NULL,
    timezone character varying DEFAULT 'Pacific/Guam'::character varying NOT NULL,
    starts_at timestamp(6) without time zone NOT NULL,
    ends_at timestamp(6) without time zone,
    venue character varying,
    summary text NOT NULL,
    rules_pdf_url character varying,
    partner_link_url character varying,
    source_kind character varying DEFAULT 'curated'::character varying NOT NULL,
    age_gate_21 boolean DEFAULT false NOT NULL,
    branch_id bigint,
    media_id bigint,
    is_sample boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    giveaway boolean DEFAULT false NOT NULL,
    price_from_cents integer,
    no_alcohol_served boolean,
    CONSTRAINT curated_events_ends_after_starts CHECK (((ends_at IS NULL) OR (ends_at >= starts_at))),
    CONSTRAINT curated_events_price_from_cents_non_negative CHECK (((price_from_cents IS NULL) OR (price_from_cents >= 0))),
    CONSTRAINT curated_events_valid_site_scope CHECK (((site_scope)::text = ANY ((ARRAY['ambros'::character varying, 'current'::character varying, 'both'::character varying])::text[]))),
    CONSTRAINT curated_events_valid_source_kind CHECK (((source_kind)::text = ANY ((ARRAY['curated'::character varying, 'hafapass'::character varying, 'hafagolf'::character varying])::text[])))
);


--
-- Name: curated_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.curated_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: curated_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.curated_events_id_seq OWNED BY public.curated_events.id;


--
-- Name: debounce_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debounce_tokens (
    id bigint NOT NULL,
    key character varying NOT NULL,
    token character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: debounce_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debounce_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debounce_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debounce_tokens_id_seq OWNED BY public.debounce_tokens.id;


--
-- Name: email_campaign_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_campaign_recipients (
    id bigint NOT NULL,
    email_campaign_id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    status character varying DEFAULT 'queued'::character varying NOT NULL,
    skip_reason character varying,
    error_code character varying,
    attempts integer DEFAULT 0 NOT NULL,
    claimed_at timestamp(6) without time zone,
    sent_at timestamp(6) without time zone,
    sandboxed boolean DEFAULT false NOT NULL,
    provider_message_id character varying,
    link_token text,
    link_token_digest character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    delivered_at timestamp(6) without time zone,
    opened_at timestamp(6) without time zone,
    clicked_at timestamp(6) without time zone,
    bounced_at timestamp(6) without time zone,
    bounce_type character varying,
    complained_at timestamp(6) without time zone,
    unsubscribed_at timestamp(6) without time zone,
    CONSTRAINT email_campaign_recipients_skip_reason CHECK ((((status)::text <> 'skipped'::text) OR (skip_reason IS NOT NULL))),
    CONSTRAINT email_campaign_recipients_valid_status CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'sending'::character varying, 'sent'::character varying, 'skipped'::character varying, 'failed'::character varying])::text[])))
);


--
-- Name: email_campaign_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.email_campaign_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: email_campaign_recipients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.email_campaign_recipients_id_seq OWNED BY public.email_campaign_recipients.id;


--
-- Name: email_campaigns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_campaigns (
    id bigint NOT NULL,
    subject character varying NOT NULL,
    preheader character varying,
    body_markdown text NOT NULL,
    segment jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying DEFAULT 'draft'::character varying NOT NULL,
    created_by_staff_user_id bigint NOT NULL,
    last_edited_by_staff_user_id bigint,
    submitted_by_staff_user_id bigint,
    submitted_at timestamp(6) without time zone,
    approved_by_staff_user_id bigint,
    approved_at timestamp(6) without time zone,
    started_by_staff_user_id bigint,
    scheduled_for timestamp(6) without time zone,
    send_started_at timestamp(6) without time zone,
    recipients_built_at timestamp(6) without time zone,
    sent_at timestamp(6) without time zone,
    stopped_at timestamp(6) without time zone,
    lock_version integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT email_campaigns_approved_shape CHECK ((((status)::text = ANY ((ARRAY['draft'::character varying, 'awaiting_approval'::character varying])::text[])) OR ((approved_by_staff_user_id IS NOT NULL) AND (approved_at IS NOT NULL)))),
    CONSTRAINT email_campaigns_body_length CHECK ((char_length(body_markdown) <= 10000)),
    CONSTRAINT email_campaigns_preheader_length CHECK (((preheader IS NULL) OR (char_length((preheader)::text) <= 150))),
    CONSTRAINT email_campaigns_scheduled_shape CHECK ((((status)::text <> 'scheduled'::text) OR (scheduled_for IS NOT NULL))),
    CONSTRAINT email_campaigns_subject_length CHECK (((char_length(btrim((subject)::text)) >= 1) AND (char_length(btrim((subject)::text)) <= 150))),
    CONSTRAINT email_campaigns_valid_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'awaiting_approval'::character varying, 'approved'::character varying, 'scheduled'::character varying, 'sending'::character varying, 'sent'::character varying, 'stopped'::character varying])::text[])))
);


--
-- Name: email_campaigns_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.email_campaigns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: email_campaigns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.email_campaigns_id_seq OWNED BY public.email_campaigns.id;


--
-- Name: external_event_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_event_snapshots (
    id bigint NOT NULL,
    source character varying NOT NULL,
    external_id character varying NOT NULL,
    payload_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    synced_at timestamp(6) without time zone NOT NULL,
    status character varying DEFAULT 'candidate'::character varying NOT NULL,
    starts_at timestamp(6) without time zone,
    curated_event_id bigint,
    decided_at timestamp(6) without time zone,
    decided_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT external_event_snapshots_promoted_has_decision CHECK ((((status)::text <> 'promoted'::text) OR (curated_event_id IS NOT NULL) OR (decided_at IS NOT NULL))),
    CONSTRAINT external_event_snapshots_valid_source CHECK (((source)::text = 'hafapass'::text)),
    CONSTRAINT external_event_snapshots_valid_status CHECK (((status)::text = ANY ((ARRAY['candidate'::character varying, 'ignored'::character varying, 'promoted'::character varying])::text[])))
);


--
-- Name: external_event_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.external_event_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: external_event_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.external_event_snapshots_id_seq OWNED BY public.external_event_snapshots.id;


--
-- Name: hero_mosaic_tiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hero_mosaic_tiles (
    id bigint NOT NULL,
    media_asset_id bigint NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    focal_point character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT hero_mosaic_tiles_focal_point_format CHECK (((focal_point IS NULL) OR ((focal_point)::text ~ '^(100|[1-9]?[0-9])% (100|[1-9]?[0-9])%$'::text)))
);


--
-- Name: hero_mosaic_tiles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.hero_mosaic_tiles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: hero_mosaic_tiles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.hero_mosaic_tiles_id_seq OWNED BY public.hero_mosaic_tiles.id;


--
-- Name: history_milestones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.history_milestones (
    id bigint NOT NULL,
    year_label character varying NOT NULL,
    era_slug character varying NOT NULL,
    stop_location character varying NOT NULL,
    title character varying NOT NULL,
    body text NOT NULL,
    media_id bigint,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    photo_media_id bigint,
    facts jsonb DEFAULT '[]'::jsonb NOT NULL,
    map_stop character varying,
    big_number character varying,
    big_number_caption character varying,
    CONSTRAINT history_milestones_big_number_caption_length CHECK (((big_number_caption IS NULL) OR (char_length((big_number_caption)::text) <= 120))),
    CONSTRAINT history_milestones_big_number_length CHECK (((big_number IS NULL) OR (char_length((big_number)::text) <= 16))),
    CONSTRAINT history_milestones_facts_array CHECK (((jsonb_typeof(facts) = 'array'::text) AND (jsonb_array_length(facts) <= 3))),
    CONSTRAINT history_milestones_map_stop_known CHECK (((map_stop IS NULL) OR ((map_stop)::text = ANY ((ARRAY['east_hagatna'::character varying, 'asan'::character varying, 'tamuning'::character varying, 'anigua'::character varying, 'harmon'::character varying, 'guam_island_wide'::character varying, 'micronesia'::character varying, 'saipan'::character varying, 'palau'::character varying, 'american_samoa'::character varying, 'harmon_american_samoa'::character varying, 'all_islands'::character varying])::text[]))))
);


--
-- Name: history_milestones_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.history_milestones_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: history_milestones_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.history_milestones_id_seq OWNED BY public.history_milestones.id;


--
-- Name: inquiries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inquiries (
    id bigint NOT NULL,
    public_reference character varying NOT NULL,
    kind character varying NOT NULL,
    assigned_team character varying NOT NULL,
    branch_id bigint NOT NULL,
    contact_name text,
    contact_email text,
    contact_phone text,
    organization_name text,
    message text,
    details_json text,
    attested_21_plus boolean DEFAULT false NOT NULL,
    is_individual_team_request boolean DEFAULT false NOT NULL,
    status character varying DEFAULT 'new'::character varying NOT NULL,
    assigned_to_staff_user_id bigint,
    internal_notes text,
    submitted_ip_hash character varying,
    is_sample boolean DEFAULT false NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    closing_outcome character varying,
    closed_at timestamp(6) without time zone,
    legal_hold_at timestamp(6) without time zone,
    legal_hold_reason text,
    anonymized_at timestamp(6) without time zone,
    CONSTRAINT inquiries_bulk_event_requires_21_plus CHECK ((((kind)::text <> 'bulk_event'::text) OR (attested_21_plus = true))),
    CONSTRAINT inquiries_details_present_until_anonymized CHECK (((anonymized_at IS NOT NULL) OR ((contact_name IS NOT NULL) AND (contact_email IS NOT NULL) AND (message IS NOT NULL)))),
    CONSTRAINT inquiries_closing_outcome CHECK (((closing_outcome IS NULL) OR ((closing_outcome)::text = ANY ((ARRAY['done'::character varying, 'approved'::character varying, 'declined'::character varying, 'referred'::character varying])::text[])))),
    CONSTRAINT inquiries_valid_assigned_team CHECK (((assigned_team)::text = ANY ((ARRAY['sales_accounts'::character varying, 'events_orders'::character varying, 'marketing_community'::character varying, 'brand_partnerships'::character varying, 'island_desk'::character varying])::text[]))),
    CONSTRAINT inquiries_valid_kind CHECK (((kind)::text = ANY ((ARRAY['new_account'::character varying, 'bulk_event'::character varying, 'sponsorship'::character varying, 'brand_partner'::character varying, 'general'::character varying])::text[]))),
    CONSTRAINT inquiries_valid_status CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'assigned'::character varying, 'closed'::character varying, 'spam'::character varying])::text[])))
);


--
-- Name: inquiries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inquiries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inquiries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inquiries_id_seq OWNED BY public.inquiries.id;


--
-- Name: inquiry_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inquiry_notes (
    id bigint NOT NULL,
    inquiry_id bigint NOT NULL,
    author_staff_user_id bigint,
    body text NOT NULL,
    source character varying DEFAULT 'staff'::character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT inquiry_notes_source_check CHECK (((source)::text = ANY ((ARRAY['staff'::character varying, 'imported'::character varying, 'legacy_tab'::character varying])::text[])))
);


--
-- Name: inquiry_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inquiry_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inquiry_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inquiry_notes_id_seq OWNED BY public.inquiry_notes.id;


--
-- Name: job_application_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_application_documents (
    id bigint NOT NULL,
    job_application_id bigint NOT NULL,
    branch_id bigint NOT NULL,
    storage_key character varying NOT NULL,
    original_filename text NOT NULL,
    content_type character varying NOT NULL,
    byte_size bigint NOT NULL,
    sha256_checksum character varying NOT NULL,
    verified_magic_bytes_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT job_application_documents_allowed_content_type CHECK (((content_type)::text = ANY ((ARRAY['application/pdf'::character varying, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'::character varying, 'image/jpeg'::character varying, 'image/png'::character varying, 'image/heic'::character varying, 'image/heif'::character varying])::text[]))),
    CONSTRAINT job_application_documents_byte_size_range CHECK (((byte_size >= 1) AND (byte_size <= 10485760))),
    CONSTRAINT job_application_documents_resumes_prefix CHECK (((storage_key)::text ~~ 'resumes/%'::text))
);


--
-- Name: job_application_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.job_application_documents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: job_application_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.job_application_documents_id_seq OWNED BY public.job_application_documents.id;


--
-- Name: job_applications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_applications (
    id bigint NOT NULL,
    job_posting_id bigint NOT NULL,
    branch_id bigint NOT NULL,
    public_reference character varying NOT NULL,
    applicant_full_name text NOT NULL,
    applicant_email text NOT NULL,
    applicant_phone text NOT NULL,
    applicant_address text,
    answers_json text NOT NULL,
    consent_attested boolean NOT NULL,
    consent_attested_at timestamp(6) without time zone NOT NULL,
    privacy_notice_version character varying NOT NULL,
    status character varying DEFAULT 'new'::character varying NOT NULL,
    internal_notes text,
    retain_until timestamp(6) without time zone NOT NULL,
    legal_hold_at timestamp(6) without time zone,
    legal_hold_reason text,
    reviewed_by_staff_user_id bigint,
    submitted_ip_hash character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    source character varying DEFAULT 'online'::character varying NOT NULL,
    entered_by_staff_user_id bigint,
    decided_at timestamp(6) without time zone,
    closed_reason character varying,
    CONSTRAINT job_applications_consent_required CHECK ((consent_attested = true)),
    CONSTRAINT job_applications_valid_closed_reason CHECK (((closed_reason IS NULL) OR ((closed_reason)::text = ANY ((ARRAY['hired'::character varying, 'not_selected'::character varying, 'withdrew'::character varying])::text[])))),
    CONSTRAINT job_applications_valid_source CHECK (((source)::text = ANY ((ARRAY['online'::character varying, 'paper'::character varying])::text[]))),
    CONSTRAINT job_applications_valid_status CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'reviewing'::character varying, 'interview'::character varying, 'closed'::character varying])::text[])))
);


--
-- Name: job_applications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.job_applications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: job_applications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.job_applications_id_seq OWNED BY public.job_applications.id;


--
-- Name: job_postings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_postings (
    id bigint NOT NULL,
    branch_id bigint NOT NULL,
    application_form_template_id bigint,
    slug character varying NOT NULL,
    title character varying NOT NULL,
    department character varying,
    employment_type character varying DEFAULT 'full_time'::character varying NOT NULL,
    location_label character varying,
    summary text NOT NULL,
    responsibilities text,
    qualifications text,
    compensation_note character varying,
    custom_fields_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    printable_pdf_url character varying,
    status character varying DEFAULT 'draft'::character varying NOT NULL,
    published_at timestamp(6) without time zone,
    closes_at timestamp(6) without time zone,
    sort_order integer DEFAULT 0 NOT NULL,
    is_sample boolean DEFAULT false NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    closed_at timestamp(6) without time zone,
    CONSTRAINT job_postings_non_negative_sort_order CHECK ((sort_order >= 0)),
    CONSTRAINT job_postings_valid_employment_type CHECK (((employment_type)::text = ANY ((ARRAY['full_time'::character varying, 'part_time'::character varying, 'seasonal'::character varying, 'temporary'::character varying])::text[]))),
    CONSTRAINT job_postings_valid_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'open'::character varying, 'closed'::character varying])::text[])))
);


--
-- Name: job_postings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.job_postings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: job_postings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.job_postings_id_seq OWNED BY public.job_postings.id;


--
-- Name: leadership_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leadership_profiles (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    title character varying NOT NULL,
    generation_label character varying,
    photo_media_id bigint,
    "position" integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT leadership_profiles_position_non_negative CHECK (("position" >= 0))
);


--
-- Name: leadership_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.leadership_profiles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: leadership_profiles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.leadership_profiles_id_seq OWNED BY public.leadership_profiles.id;


--
-- Name: legacy_reward_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_reward_batches (
    id bigint NOT NULL,
    reference character varying NOT NULL,
    points integer NOT NULL,
    valid_from timestamp(6) without time zone NOT NULL,
    valid_until timestamp(6) without time zone NOT NULL,
    voided_at timestamp(6) without time zone,
    use_policy character varying NOT NULL,
    CONSTRAINT legacy_batch_policy CHECK (((use_policy)::text = ANY ((ARRAY['single_use'::character varying, 'per_member_once'::character varying])::text[]))),
    CONSTRAINT legacy_batch_terms CHECK ((((points >= 1) AND (points <= 1000)) AND (valid_from < valid_until)))
);


--
-- Name: legacy_reward_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.legacy_reward_batches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: legacy_reward_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.legacy_reward_batches_id_seq OWNED BY public.legacy_reward_batches.id;


--
-- Name: legacy_reward_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legacy_reward_codes (
    id bigint NOT NULL,
    legacy_reward_batch_id bigint NOT NULL,
    code_hmac_hash character varying NOT NULL,
    CONSTRAINT legacy_code_hash_only CHECK (((code_hmac_hash)::text ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: legacy_reward_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.legacy_reward_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: legacy_reward_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.legacy_reward_codes_id_seq OWNED BY public.legacy_reward_codes.id;


--
-- Name: media_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_assets (
    id bigint NOT NULL,
    object_key character varying NOT NULL,
    public_url character varying,
    alt_text character varying NOT NULL,
    license_status character varying DEFAULT 'placeholder'::character varying NOT NULL,
    depicts_alcohol_or_tobacco boolean DEFAULT false NOT NULL,
    needs_supplier_clearance boolean DEFAULT false NOT NULL,
    usage_scope character varying DEFAULT 'open_corporate'::character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    shows_minors boolean DEFAULT false NOT NULL,
    status character varying DEFAULT 'ready'::character varying NOT NULL,
    kind character varying DEFAULT 'image'::character varying NOT NULL,
    original_filename character varying,
    content_type character varying,
    byte_size bigint,
    width integer,
    height integer,
    variants jsonb DEFAULT '{}'::jsonb NOT NULL,
    focal_point character varying,
    credit character varying,
    refusal_reason character varying,
    uploaded_by_staff_user_id bigint,
    processed_at timestamp(6) without time zone,
    replaced_at timestamp(6) without time zone,
    archived_at timestamp(6) without time zone,
    supplier_approved_at timestamp(6) without time zone,
    supplier_approved_by_staff_user_id bigint,
    supplier_approval_note character varying,
    CONSTRAINT media_assets_focal_point_format CHECK (((focal_point IS NULL) OR ((focal_point)::text ~ '^(100|[1-9]?[0-9])% (100|[1-9]?[0-9])%$'::text))),
    CONSTRAINT media_assets_no_alcohol_in_open_corporate CHECK ((NOT ((depicts_alcohol_or_tobacco = true) AND ((usage_scope)::text = 'open_corporate'::text)))),
    CONSTRAINT media_assets_valid_kind CHECK (((kind)::text = ANY ((ARRAY['image'::character varying, 'document'::character varying])::text[]))),
    CONSTRAINT media_assets_valid_license_status CHECK (((license_status)::text = ANY ((ARRAY['placeholder'::character varying, 'needs_rights'::character varying, 'licensed'::character varying, 'ambros_official'::character varying])::text[]))),
    CONSTRAINT media_assets_valid_status CHECK (((status)::text = ANY ((ARRAY['processing'::character varying, 'ready'::character varying, 'refused'::character varying, 'archived'::character varying])::text[]))),
    CONSTRAINT media_assets_valid_usage_scope CHECK (((usage_scope)::text = ANY ((ARRAY['open_corporate'::character varying, 'gated_alcohol'::character varying, 'archival_corporate'::character varying, 'current_guam'::character varying])::text[])))
);


--
-- Name: media_assets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.media_assets_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: media_assets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.media_assets_id_seq OWNED BY public.media_assets.id;


--
-- Name: notification_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_deliveries (
    id bigint NOT NULL,
    alert_kind character varying NOT NULL,
    subject_type character varying NOT NULL,
    subject_id bigint NOT NULL,
    reference character varying,
    branch_id bigint,
    status character varying DEFAULT 'queued'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    recipient_count integer DEFAULT 0 NOT NULL,
    sandboxed boolean DEFAULT false NOT NULL,
    error_code character varying,
    last_error character varying,
    provider_message_id character varying,
    last_attempted_at timestamp(6) without time zone,
    delivered_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    target_staff_user_id bigint,
    link_token text,
    CONSTRAINT notification_deliveries_alert_kind_check CHECK (((alert_kind)::text = ANY ((ARRAY['new_inquiry'::character varying, 'new_application'::character varying, 'inquiry_assigned'::character varying, 'drawing_winner'::character varying, 'email_confirmation'::character varying, 'notify_me'::character varying])::text[]))),
    CONSTRAINT notification_deliveries_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'delivered'::character varying, 'failed'::character varying, 'skipped'::character varying])::text[])))
);


--
-- Name: notification_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_recipients (
    id bigint NOT NULL,
    alert_kind character varying NOT NULL,
    team character varying,
    branch_id bigint,
    email character varying NOT NULL,
    created_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT notification_recipients_alert_kind_check CHECK (((alert_kind)::text = ANY ((ARRAY['new_inquiry'::character varying, 'new_application'::character varying])::text[]))),
    CONSTRAINT notification_recipients_team_check CHECK (((team IS NULL) OR (((alert_kind)::text = 'new_inquiry'::text) AND ((team)::text = ANY ((ARRAY['sales_accounts'::character varying, 'events_orders'::character varying, 'marketing_community'::character varying, 'brand_partnerships'::character varying, 'island_desk'::character varying])::text[])))))
);


--
-- Name: notify_interests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notify_interests (
    id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    target_type character varying NOT NULL,
    target_id bigint NOT NULL,
    notified_at timestamp(6) without time zone,
    cancelled_at timestamp(6) without time zone,
    cancel_reason character varying,
    channels character varying[] DEFAULT '{}'::character varying[] NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT notify_interests_cancel_reason CHECK ((((cancelled_at IS NULL) AND (cancel_reason IS NULL)) OR ((cancelled_at IS NOT NULL) AND ((cancel_reason)::text = ANY ((ARRAY['member'::character varying, 'account_closed'::character varying, 'member_inactive'::character varying, 'target_gone'::character varying, 'target_closed'::character varying])::text[]))))),
    CONSTRAINT notify_interests_told_or_cancelled CHECK (((notified_at IS NULL) OR (cancelled_at IS NULL))),
    CONSTRAINT notify_interests_valid_channels CHECK ((channels <@ ARRAY['in_app'::character varying, 'email'::character varying, 'sms'::character varying])),
    CONSTRAINT notify_interests_valid_target_type CHECK (((target_type)::text = ANY ((ARRAY['promotion'::character varying, 'reward_item'::character varying])::text[])))
);


--
-- Name: notify_interests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notify_interests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notify_interests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notify_interests_id_seq OWNED BY public.notify_interests.id;


--
-- Name: outbound_clicks; Type: TABLE; Schema: public; Owner: -
--
-- Name: media_uploads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_uploads (
    id bigint NOT NULL,
    public_id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_user_id bigint NOT NULL,
    media_asset_id bigint,
    purpose character varying DEFAULT 'create'::character varying NOT NULL,
    slot character varying,
    branch_id bigint,
    brand_id bigint,
    incoming_object_key character varying NOT NULL,
    original_filename character varying NOT NULL,
    declared_content_type character varying NOT NULL,
    declared_byte_size bigint NOT NULL,
    status character varying DEFAULT 'pending'::character varying NOT NULL,
    refusal_reason character varying,
    pending_attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL,
    consumed_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    brand_category_id bigint,
    CONSTRAINT media_uploads_allowed_content_type CHECK (((declared_content_type)::text = ANY ((ARRAY['image/jpeg'::character varying, 'image/png'::character varying, 'image/webp'::character varying, 'image/heic'::character varying, 'image/heif'::character varying])::text[]))),
    CONSTRAINT media_uploads_byte_size_range CHECK (((declared_byte_size >= 1) AND (declared_byte_size <= 26214400))),
    CONSTRAINT media_uploads_incoming_prefix CHECK (((incoming_object_key)::text ~~ 'incoming/%'::text)),
    CONSTRAINT media_uploads_valid_purpose CHECK (((purpose)::text = ANY ((ARRAY['create'::character varying, 'replace'::character varying])::text[]))),
    CONSTRAINT media_uploads_valid_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'ready'::character varying, 'refused'::character varying, 'expired'::character varying])::text[])))
);


--
-- Name: media_uploads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.media_uploads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: media_uploads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.media_uploads_id_seq OWNED BY public.media_uploads.id;


--

CREATE TABLE public.outbound_clicks (
    id bigint NOT NULL,
    target_type character varying NOT NULL,
    target_id bigint NOT NULL,
    destination_url character varying NOT NULL,
    clicked_at timestamp(6) without time zone NOT NULL,
    anonymized_bucket character varying NOT NULL,
    CONSTRAINT outbound_clicks_valid_target_type CHECK (((target_type)::text = 'CuratedEvent'::text))
);


--
-- Name: member_list_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.member_list_entries (
    id bigint NOT NULL,
    member_list_id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    consent_source character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT member_list_entries_consent_source_length CHECK (((char_length(btrim((consent_source)::text)) >= 1) AND (char_length(btrim((consent_source)::text)) <= 120)))
);


--
-- Name: member_list_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.member_list_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: member_list_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.member_list_entries_id_seq OWNED BY public.member_list_entries.id;


--
-- Name: member_lists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.member_lists (
    id bigint NOT NULL,
    name character varying NOT NULL,
    created_by_staff_user_id bigint NOT NULL,
    rows_total integer DEFAULT 0 NOT NULL,
    matched_count integer DEFAULT 0 NOT NULL,
    refused_counts jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT member_lists_name_length CHECK (((char_length(btrim((name)::text)) >= 1) AND (char_length(btrim((name)::text)) <= 80)))
);


--
-- Name: member_lists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.member_lists_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: member_lists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.member_lists_id_seq OWNED BY public.member_lists.id;


--
-- Name: notification_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notification_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: outbound_clicks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.outbound_clicks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notification_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notification_deliveries_id_seq OWNED BY public.notification_deliveries.id;


--
-- Name: notification_recipients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notification_recipients_id_seq OWNED BY public.notification_recipients.id;


--
-- Name: outbound_clicks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.outbound_clicks_id_seq OWNED BY public.outbound_clicks.id;


--
-- Name: pending_uploads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pending_uploads (
    id bigint NOT NULL,
    token_digest character varying NOT NULL,
    job_posting_id bigint NOT NULL,
    incoming_object_key character varying NOT NULL,
    original_filename text NOT NULL,
    declared_content_type character varying NOT NULL,
    declared_byte_size bigint NOT NULL,
    status character varying DEFAULT 'pending'::character varying NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL,
    consumed_at timestamp(6) without time zone,
    consumed_by_job_application_id bigint,
    submitted_ip_hash character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT pending_uploads_allowed_content_type CHECK (((declared_content_type)::text = ANY ((ARRAY['application/pdf'::character varying, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'::character varying, 'image/jpeg'::character varying, 'image/png'::character varying, 'image/heic'::character varying, 'image/heif'::character varying])::text[]))),
    CONSTRAINT pending_uploads_byte_size_range CHECK (((declared_byte_size >= 1) AND (declared_byte_size <= 10485760))),
    CONSTRAINT pending_uploads_incoming_prefix CHECK (((incoming_object_key)::text ~~ 'incoming/%'::text)),
    CONSTRAINT pending_uploads_valid_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'consumed'::character varying, 'expired'::character varying, 'rejected'::character varying])::text[])))
);


--
-- Name: pending_uploads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pending_uploads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pending_uploads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pending_uploads_id_seq OWNED BY public.pending_uploads.id;


--
-- Name: pickup_stores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pickup_stores (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    village character varying NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    address character varying,
    hours_text character varying,
    pickup_weekdays integer[] DEFAULT '{1,2,3,4,5,6}'::integer[] NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_sample boolean DEFAULT false NOT NULL,
    pickup_slots jsonb DEFAULT '[{"end": "12:00", "start": "10:00"}, {"end": "15:00", "start": "13:00"}, {"end": "18:00", "start": "16:00"}]'::jsonb NOT NULL,
    visit_window_capacity integer,
    closed_dates date[] DEFAULT '{}'::date[] NOT NULL,
    CONSTRAINT pickup_stores_closed_dates_size CHECK ((cardinality(closed_dates) <= 400)),
    CONSTRAINT pickup_stores_valid_slots CHECK (((jsonb_typeof(pickup_slots) = 'array'::text) AND ((jsonb_array_length(pickup_slots) >= 1) AND (jsonb_array_length(pickup_slots) <= 12)))),
    CONSTRAINT pickup_stores_valid_weekdays CHECK ((((cardinality(pickup_weekdays) >= 1) AND (cardinality(pickup_weekdays) <= 7)) AND (pickup_weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]))),
    CONSTRAINT pickup_stores_visit_window_capacity_range CHECK (((visit_window_capacity IS NULL) OR ((visit_window_capacity >= 1) AND (visit_window_capacity <= 1000))))
);


--
-- Name: pickup_stores_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pickup_stores_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pickup_stores_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pickup_stores_id_seq OWNED BY public.pickup_stores.id;


--
-- Name: platform_runtime_markers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_runtime_markers (
    id bigint NOT NULL,
    singleton_guard boolean DEFAULT true NOT NULL,
    platform_environment character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT platform_runtime_markers_singleton_guard_true CHECK ((singleton_guard = true)),
    CONSTRAINT platform_runtime_markers_valid_environment CHECK (((platform_environment)::text = ANY (ARRAY[('development'::character varying)::text, ('test'::character varying)::text, ('preview'::character varying)::text, ('production'::character varying)::text])))
);


--
-- Name: platform_runtime_markers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.platform_runtime_markers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: platform_runtime_markers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.platform_runtime_markers_id_seq OWNED BY public.platform_runtime_markers.id;


--
-- Name: promotion_brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promotion_brands (
    id bigint NOT NULL,
    promotion_id bigint NOT NULL,
    brand_id bigint NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT promotion_brands_non_negative_position CHECK (("position" >= 0))
);


--
-- Name: promotion_brands_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.promotion_brands_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: promotion_brands_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.promotion_brands_id_seq OWNED BY public.promotion_brands.id;


--
-- Name: promotions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promotions (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    title character varying NOT NULL,
    summary character varying NOT NULL,
    timezone character varying DEFAULT 'Pacific/Guam'::character varying NOT NULL,
    hero_media_id bigint,
    starts_at timestamp(6) without time zone NOT NULL,
    ends_at timestamp(6) without time zone NOT NULL,
    official_rules_markdown text NOT NULL,
    sase_amoe_instructions text NOT NULL,
    og_image_approved boolean DEFAULT false NOT NULL,
    is_raffle_demo boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    is_sample boolean DEFAULT false NOT NULL,
    created_by_staff_user_id bigint,
    updated_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT promotions_ends_after_start CHECK ((ends_at > starts_at)),
    CONSTRAINT promotions_official_rules_present CHECK ((char_length(btrim(official_rules_markdown)) > 0)),
    CONSTRAINT promotions_sase_amoe_present CHECK ((char_length(btrim(sase_amoe_instructions)) > 0)),
    CONSTRAINT promotions_summary_length CHECK (((char_length((summary)::text) >= 1) AND (char_length((summary)::text) <= 160))),
    CONSTRAINT promotions_title_length CHECK (((char_length((title)::text) >= 1) AND (char_length((title)::text) <= 120)))
);


--
-- Name: promotions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.promotions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: promotions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.promotions_id_seq OWNED BY public.promotions.id;


--
-- Name: resend_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resend_webhook_events (
    id bigint NOT NULL,
    svix_id character varying NOT NULL,
    event_type character varying NOT NULL,
    received_at timestamp(6) without time zone NOT NULL
);


--
-- Name: resend_webhook_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.resend_webhook_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: resend_webhook_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.resend_webhook_events_id_seq OWNED BY public.resend_webhook_events.id;


--
-- Name: reward_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_categories (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    system boolean DEFAULT false NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT reward_categories_name_length CHECK (((char_length(btrim((name)::text)) >= 1) AND (char_length(btrim((name)::text)) <= 40))),
    CONSTRAINT reward_categories_reserved_slugs CHECK (((slug)::text <> ALL ((ARRAY['new'::character varying, 'all'::character varying, 'drop'::character varying])::text[]))),
    CONSTRAINT reward_categories_slug_format CHECK ((((slug)::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (char_length((slug)::text) <= 40))),
    CONSTRAINT reward_categories_sort_order_non_negative CHECK ((sort_order >= 0)),
    CONSTRAINT reward_categories_system_slug CHECK ((system = ((slug)::text = 'raffle'::text)))
);


--
-- Name: reward_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_categories_id_seq OWNED BY public.reward_categories.id;


--
-- Name: reward_drawing_winners; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_drawing_winners (
    id bigint NOT NULL,
    reward_item_id bigint NOT NULL,
    reward_redemption_id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    "position" integer NOT NULL,
    status character varying DEFAULT 'won'::character varying NOT NULL,
    drawn_at timestamp(6) without time zone NOT NULL,
    drawn_by_staff_user_id bigint,
    request_key character varying NOT NULL,
    pool jsonb NOT NULL,
    pool_total integer NOT NULL,
    random_value bigint NOT NULL,
    claim_by timestamp(6) without time zone NOT NULL,
    replaces_winner_id bigint,
    redrawn_at timestamp(6) without time zone,
    redrawn_by_staff_user_id bigint,
    redraw_reason character varying,
    voided_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    redraw_note text,
    CONSTRAINT reward_drawing_winners_pool_array CHECK ((jsonb_typeof(pool) = 'array'::text)),
    CONSTRAINT reward_drawing_winners_position_range CHECK ((("position" >= 1) AND ("position" <= 50))),
    CONSTRAINT reward_drawing_winners_random_in_pool CHECK (((pool_total >= 1) AND (random_value >= 0) AND (random_value < pool_total))),
    CONSTRAINT reward_drawing_winners_redraw_shape CHECK (
CASE
    WHEN ((status)::text = 'redrawn'::text) THEN ((redrawn_at IS NOT NULL) AND (redraw_reason IS NOT NULL) AND ((redraw_reason)::text = ANY ((ARRAY['did_not_claim'::character varying, 'not_eligible'::character varying])::text[])) AND (((redraw_reason)::text <> 'not_eligible'::text) OR ((redraw_note IS NOT NULL) AND ((char_length(btrim(redraw_note)) >= 1) AND (char_length(btrim(redraw_note)) <= 300)))))
    ELSE ((redrawn_at IS NULL) AND (redraw_reason IS NULL) AND (redrawn_by_staff_user_id IS NULL) AND (redraw_note IS NULL))
END),
    CONSTRAINT reward_drawing_winners_request_key_format CHECK (((request_key)::text ~ '^[A-Za-z0-9_-]{8,64}$'::text)),
    CONSTRAINT reward_drawing_winners_valid_status CHECK (((status)::text = ANY ((ARRAY['won'::character varying, 'redrawn'::character varying, 'void'::character varying])::text[]))),
    CONSTRAINT reward_drawing_winners_void_shape CHECK ((((status)::text = 'void'::text) = (voided_at IS NOT NULL)))
);


--
-- Name: reward_drawing_winners_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_drawing_winners_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_drawing_winners_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_drawing_winners_id_seq OWNED BY public.reward_drawing_winners.id;


--
-- Name: reward_item_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_item_categories (
    id bigint NOT NULL,
    reward_item_id bigint NOT NULL,
    reward_category_id bigint NOT NULL,
    created_at timestamp(6) without time zone DEFAULT now() NOT NULL
);


--
-- Name: reward_item_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_item_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_item_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_item_categories_id_seq OWNED BY public.reward_item_categories.id;


--
-- Name: reward_import_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_import_members (
    id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    source character varying NOT NULL,
    legacy_member_id text NOT NULL,
    batch_id uuid NOT NULL,
    rolled_back_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    join_email_digest character varying,
    expires_on date
);


--
-- Name: reward_import_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_import_members_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_import_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_import_members_id_seq OWNED BY public.reward_import_members.id;


--
-- Name: reward_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_items (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    title character varying NOT NULL,
    short_name character varying NOT NULL,
    description text,
    kind character varying NOT NULL,
    category character varying NOT NULL,
    also_in_categories character varying[] DEFAULT '{}'::character varying[] NOT NULL,
    brand_id bigint,
    points_cost integer NOT NULL,
    sizes_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    stock_qty integer DEFAULT 0 NOT NULL,
    per_member_limit integer,
    draw_at timestamp(6) without time zone,
    official_rules_url character varying,
    sase_amoe_instructions text,
    media_id bigint,
    image_path character varying,
    image_alt character varying,
    image_framed boolean DEFAULT false NOT NULL,
    is_new boolean DEFAULT false NOT NULL,
    on_ladder boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    is_sample boolean DEFAULT false NOT NULL,
    created_by_staff_user_id bigint,
    updated_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    prize_content_attested boolean DEFAULT false NOT NULL,
    category_id bigint NOT NULL,
    drawing_called_off_at timestamp(6) without time zone,
    drawing_called_off_by_staff_user_id bigint,
    drawing_drawn_at timestamp(6) without time zone,
    CONSTRAINT reward_items_draw_only_for_raffles CHECK (((draw_at IS NULL) OR ((kind)::text = 'raffle'::text))),
    CONSTRAINT reward_items_image_path_format CHECK (((image_path IS NULL) OR (((image_path)::text ~ '^[a-z0-9][a-z0-9/._-]{0,200}$'::text) AND ((image_path)::text !~ '(^|/)[.]{1,2}(/|$)'::text) AND ((image_path)::text !~ '//'::text)))),
    CONSTRAINT reward_items_official_rules_url_https CHECK (((official_rules_url IS NULL) OR ((official_rules_url)::text ~ '^https://[^/?#[:space:]]+([/?#][^[:space:]]*)?$'::text))),
    CONSTRAINT reward_items_per_member_limit_positive CHECK (((per_member_limit IS NULL) OR (per_member_limit >= 1))),
    CONSTRAINT reward_items_points_cost_range CHECK (((points_cost >= 1) AND (points_cost <= 100000))),
    CONSTRAINT reward_items_raffle_category_matches_kind CHECK ((((kind)::text = 'raffle'::text) = ((category)::text = 'raffle'::text))),
    CONSTRAINT reward_items_short_name_length CHECK (((char_length((short_name)::text) >= 1) AND (char_length((short_name)::text) <= 60))),
    CONSTRAINT reward_items_sizes_array CHECK ((jsonb_typeof(sizes_json) = 'array'::text)),
    CONSTRAINT reward_items_stock_qty_non_negative CHECK ((stock_qty >= 0)),
    CONSTRAINT reward_items_title_length CHECK (((char_length((title)::text) >= 1) AND (char_length((title)::text) <= 120))),
    CONSTRAINT reward_items_valid_kind CHECK (((kind)::text = ANY ((ARRAY['merch'::character varying, 'raffle'::character varying])::text[])))
);


--
-- Name: reward_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_items_id_seq OWNED BY public.reward_items.id;


--
-- Name: reward_ledger_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_ledger_entries (
    id bigint NOT NULL,
    consumer_account_id bigint NOT NULL,
    entry_kind character varying NOT NULL,
    delta_points integer NOT NULL,
    idempotency_key character varying NOT NULL,
    reward_qr_code_id bigint,
    reason character varying NOT NULL,
    created_at timestamp(6) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    reward_redemption_id bigint,
    adjusted_by_staff_user_id bigint,
    adjustment_reason character varying,
    adjustment_note text,
    import_batch_id uuid,
    legacy_member_id text,
    CONSTRAINT reward_ledger_entries_import_shape CHECK (
CASE
    WHEN ((entry_kind)::text = ANY ((ARRAY['legacy_opening_balance'::character varying, 'legacy_adjustment'::character varying, 'legacy_reversal'::character varying])::text[])) THEN ((import_batch_id IS NOT NULL) AND (legacy_member_id IS NOT NULL) AND (reward_qr_code_id IS NULL) AND (reward_redemption_id IS NULL) AND (((entry_kind)::text <> 'legacy_opening_balance'::text) OR (delta_points > 0)) AND (((entry_kind)::text <> 'legacy_reversal'::text) OR (delta_points < 0)))
    ELSE ((import_batch_id IS NULL) AND (legacy_member_id IS NULL))
END),
    CONSTRAINT reward_ledger_entries_nonzero_delta CHECK ((delta_points <> 0)),
    CONSTRAINT reward_ledger_entries_qr_claim_shape CHECK ((((entry_kind)::text <> 'qr_claim'::text) OR ((reward_qr_code_id IS NOT NULL) AND (delta_points > 0)))),
    CONSTRAINT reward_ledger_entries_redemption_refund_shape CHECK ((((entry_kind)::text <> 'redemption_refund'::text) OR ((reward_redemption_id IS NOT NULL) AND (delta_points > 0) AND (reward_qr_code_id IS NULL)))),
    CONSTRAINT reward_ledger_entries_redemption_shape CHECK ((((entry_kind)::text <> 'redemption'::text) OR ((reward_redemption_id IS NOT NULL) AND (delta_points < 0) AND (reward_qr_code_id IS NULL)))),
    CONSTRAINT reward_ledger_entries_staff_adjustment_shape CHECK (
CASE
    WHEN ((entry_kind)::text = 'staff_adjustment'::text) THEN ((adjusted_by_staff_user_id IS NOT NULL) AND (adjustment_reason IS NOT NULL) AND ((adjustment_reason)::text = ANY ((ARRAY['lost_or_damaged_card'::character varying, 'scan_failed'::character varying, 'goodwill'::character varying, 'correction'::character varying, 'other'::character varying])::text[])) AND (adjustment_note IS NOT NULL) AND ((char_length(btrim(adjustment_note)) >= 1) AND (char_length(btrim(adjustment_note)) <= 500)) AND ((delta_points >= '-100000'::integer) AND (delta_points <= 100000)) AND (reward_qr_code_id IS NULL) AND (reward_redemption_id IS NULL))
    ELSE ((adjusted_by_staff_user_id IS NULL) AND (adjustment_reason IS NULL) AND (adjustment_note IS NULL))
END),
    CONSTRAINT reward_ledger_entries_valid_kind CHECK ((((entry_kind)::text = ANY ((ARRAY['qr_claim'::character varying, 'redemption'::character varying, 'redemption_refund'::character varying, 'staff_adjustment'::character varying, 'legacy_opening_balance'::character varying, 'legacy_adjustment'::character varying, 'legacy_reversal'::character varying])::text[])) OR (((entry_kind)::text = 'legacy_code_claim'::text) AND (delta_points > 0) AND (reward_qr_code_id IS NULL) AND (reward_redemption_id IS NULL))))
);


--
-- Name: reward_ledger_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_ledger_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_ledger_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_ledger_entries_id_seq OWNED BY public.reward_ledger_entries.id;


--
-- Name: reward_qr_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_qr_batches (
    id bigint NOT NULL,
    public_reference character varying NOT NULL,
    label character varying NOT NULL,
    brand_id bigint NOT NULL,
    points_value integer NOT NULL,
    codes_count integer NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL,
    pdf_generated_at timestamp(6) without time zone,
    voided_at timestamp(6) without time zone,
    created_by_staff_user_id bigint,
    voided_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    note text,
    print_format character varying DEFAULT 'pdf'::character varying NOT NULL,
    print_status character varying DEFAULT 'downloaded'::character varying NOT NULL,
    print_storage_key character varying,
    print_file_expires_at timestamp(6) without time zone,
    print_downloaded_at timestamp(6) without time zone,
    print_downloaded_by_staff_user_id bigint,
    print_deleted_at timestamp(6) without time zone,
    CONSTRAINT reward_qr_batches_codes_count_range CHECK (((codes_count >= 1) AND (codes_count <= 5000))),
    CONSTRAINT reward_qr_batches_expires_after_creation CHECK ((expires_at > created_at)),
    CONSTRAINT reward_qr_batches_label_length CHECK (((char_length((label)::text) >= 1) AND (char_length((label)::text) <= 120))),
    CONSTRAINT reward_qr_batches_note_length CHECK ((char_length(note) <= 500)),
    CONSTRAINT reward_qr_batches_pdf_codes_count CHECK ((((print_format)::text <> 'pdf'::text) OR (codes_count <= 1000))),
    CONSTRAINT reward_qr_batches_points_value_range CHECK (((points_value >= 1) AND (points_value <= 1000))),
    CONSTRAINT reward_qr_batches_print_format CHECK (((print_format)::text = ANY ((ARRAY['pdf'::character varying, 'csv'::character varying])::text[]))),
    CONSTRAINT reward_qr_batches_print_status CHECK (((print_status)::text = ANY ((ARRAY['queued'::character varying, 'ready'::character varying, 'downloaded'::character varying, 'deleted'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT reward_qr_batches_ready_file_shape CHECK ((((print_status)::text <> 'ready'::text) OR ((print_storage_key IS NOT NULL) AND (print_file_expires_at IS NOT NULL) AND (pdf_generated_at IS NOT NULL)))),
    CONSTRAINT reward_qr_batches_unbuilt_file_shape CHECK ((((print_status)::text <> ALL ((ARRAY['queued'::character varying, 'failed'::character varying])::text[])) OR (print_storage_key IS NULL)))
);


--
-- Name: reward_qr_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_qr_batches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_qr_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_qr_batches_id_seq OWNED BY public.reward_qr_batches.id;


--
-- Name: reward_qr_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_qr_codes (
    id bigint NOT NULL,
    reward_qr_batch_id bigint NOT NULL,
    serial integer NOT NULL,
    code_hmac_hash character varying NOT NULL,
    claimed_by_consumer_id bigint,
    claimed_at timestamp(6) without time zone,
    voided_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT reward_qr_codes_claimer_requires_claimed_at CHECK (((claimed_by_consumer_id IS NULL) OR (claimed_at IS NOT NULL))),
    CONSTRAINT reward_qr_codes_hmac_hash_only CHECK (((code_hmac_hash)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT reward_qr_codes_positive_serial CHECK ((serial >= 1))
);


--
-- Name: reward_qr_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_qr_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_qr_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_qr_codes_id_seq OWNED BY public.reward_qr_codes.id;


--
-- Name: reward_redemptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reward_redemptions (
    id bigint NOT NULL,
    confirmation_code character varying NOT NULL,
    consumer_account_id bigint NOT NULL,
    reward_item_id bigint NOT NULL,
    kind character varying NOT NULL,
    entries integer DEFAULT 1 NOT NULL,
    points_spent integer NOT NULL,
    selected_size character varying,
    pickup_store_id bigint,
    pickup_date date,
    pickup_window character varying,
    pickup_window_ends_at timestamp(6) without time zone,
    expires_at timestamp(6) without time zone,
    status character varying NOT NULL,
    id_checked_by_staff_user_id bigint,
    id_checked_at timestamp(6) without time zone,
    cancelled_at timestamp(6) without time zone,
    cancelled_by_staff_user_id bigint,
    cancel_source character varying,
    expired_at timestamp(6) without time zone,
    refunded_ledger_entry_id bigint,
    request_key character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    no_show_at timestamp(6) without time zone,
    no_show_by_staff_user_id bigint,
    staff_action_key character varying,
    dispatched_at timestamp(6) without time zone,
    dispatched_by_id bigint,
    reward_drawing_winner_id bigint,
    visit_missed_at timestamp(6) without time zone,
    CONSTRAINT reward_redemptions_cancelled_at_present CHECK ((((status)::text <> 'cancelled'::text) OR (cancelled_at IS NOT NULL))),
    CONSTRAINT reward_redemptions_confirmation_code_format CHECK (((confirmation_code)::text ~ '^CG-[A-Z0-9]{6}$'::text)),
    CONSTRAINT reward_redemptions_entries_range CHECK (((entries >= 1) AND (entries <= 10))),
    CONSTRAINT reward_redemptions_expired_at_present CHECK ((((status)::text <> 'expired'::text) OR (expired_at IS NOT NULL))),
    CONSTRAINT reward_redemptions_fulfilled_id_checked CHECK ((((status)::text <> 'fulfilled'::text) OR (id_checked_at IS NOT NULL))),
    CONSTRAINT reward_redemptions_no_show_at_present CHECK ((((status)::text <> 'no_show'::text) OR (no_show_at IS NOT NULL))),
    CONSTRAINT reward_redemptions_pickup_shape CHECK ((((kind)::text <> 'pickup'::text) OR ((entries = 1) AND ((status)::text <> 'entered'::text) AND (pickup_store_id IS NOT NULL) AND (pickup_date IS NOT NULL) AND (pickup_window IS NOT NULL) AND (pickup_window_ends_at IS NOT NULL) AND (expires_at IS NOT NULL) AND (expires_at = (pickup_window_ends_at + '7 days'::interval))))),
    CONSTRAINT reward_redemptions_points_positive CHECK (
CASE
    WHEN (reward_drawing_winner_id IS NULL) THEN (points_spent > 0)
    ELSE (((kind)::text = 'pickup'::text) AND (points_spent = 0))
END),
    CONSTRAINT reward_redemptions_raffle_entry_shape CHECK ((((kind)::text <> 'raffle_entry'::text) OR (((status)::text = ANY ((ARRAY['entered'::character varying, 'cancelled'::character varying])::text[])) AND (pickup_store_id IS NULL) AND (pickup_date IS NULL) AND (pickup_window IS NULL) AND (pickup_window_ends_at IS NULL) AND (expires_at IS NULL) AND (selected_size IS NULL) AND (reward_drawing_winner_id IS NULL)))),
    CONSTRAINT reward_redemptions_request_key_format CHECK (((request_key IS NULL) OR ((request_key)::text ~ '^[A-Za-z0-9_-]{8,64}$'::text))),
    CONSTRAINT reward_redemptions_staff_action_key_format CHECK (((staff_action_key IS NULL) OR ((staff_action_key)::text ~ '^[A-Za-z0-9_-]{8,64}$'::text))),
    CONSTRAINT reward_redemptions_valid_cancel_source CHECK (((cancel_source IS NULL) OR ((cancel_source)::text = ANY ((ARRAY['consumer'::character varying, 'staff'::character varying])::text[])))),
    CONSTRAINT reward_redemptions_valid_kind CHECK (((kind)::text = ANY ((ARRAY['pickup'::character varying, 'raffle_entry'::character varying])::text[]))),
    CONSTRAINT reward_redemptions_valid_status CHECK (((status)::text = ANY ((ARRAY['pending_pickup'::character varying, 'fulfilled'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'entered'::character varying, 'no_show'::character varying])::text[]))),
    CONSTRAINT reward_redemptions_valid_window CHECK (((pickup_window IS NULL) OR ((pickup_window)::text = ANY ((ARRAY['am'::character varying, 'mid'::character varying, 'pm'::character varying])::text[])) OR (((pickup_window)::text ~ '^([01][0-9]|2[0-3])[0-5][0-9]-([01][0-9]|2[0-3])[0-5][0-9]$'::text) AND ("left"((pickup_window)::text, 4) < "right"((pickup_window)::text, 4)))))
);


--
-- Name: reward_redemptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reward_redemptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reward_redemptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reward_redemptions_id_seq OWNED BY public.reward_redemptions.id;


--
-- Name: sample_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sample_records (
    id bigint NOT NULL,
    record_type character varying NOT NULL,
    record_id bigint NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: sample_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sample_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sample_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sample_records_id_seq OWNED BY public.sample_records.id;


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: service_markets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_markets (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    region_group character varying NOT NULL,
    serving_branch_id bigint NOT NULL,
    description text,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT service_markets_valid_region_group CHECK (((region_group)::text = ANY ((ARRAY['fsm'::character varying, 'marshall_islands'::character varying])::text[])))
);


--
-- Name: service_markets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.service_markets_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: service_markets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.service_markets_id_seq OWNED BY public.service_markets.id;


--
-- Name: site_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_settings (
    id bigint NOT NULL,
    singleton_guard boolean DEFAULT true NOT NULL,
    age_gate_copy_version integer DEFAULT 1 NOT NULL,
    hero_eyebrow character varying DEFAULT 'Est. 1949 · Guam · Saipan · Palau · American Samoa'::character varying NOT NULL,
    hero_headline character varying DEFAULT '500 cases in 1949. All of Oceania today.'::character varying NOT NULL,
    hero_subheadline text DEFAULT ''::text NOT NULL,
    hero_then_label character varying DEFAULT 'Tamuning · 1960s'::character varying NOT NULL,
    hero_now_label character varying DEFAULT 'Harmon · Today'::character varying NOT NULL,
    hero_then_media_id bigint,
    hero_now_media_id bigint,
    responsible_drinking_notice character varying DEFAULT '21+ · Enjoy responsibly'::character varying NOT NULL,
    current_guam_bridge_copy text DEFAULT ''::text NOT NULL,
    terms_markdown text DEFAULT ''::text NOT NULL,
    privacy_markdown text DEFAULT ''::text NOT NULL,
    applicant_privacy_notice text DEFAULT ''::text NOT NULL,
    footer_greeting character varying DEFAULT 'Håfa Adai!'::character varying NOT NULL,
    updated_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    hero_mosaic_target_media_id bigint,
    brands_door_media_id bigint,
    team_media_id bigint,
    hero_mosaic_caption character varying DEFAULT 'Ambros headquarters · Harmon, Guam'::character varying,
    team_media_caption character varying DEFAULT 'Ambros family and managers · Harmon, Guam'::character varying,
    then_now_heading character varying,
    then_now_lede character varying,
    then_caption_title character varying,
    then_caption_text character varying,
    now_caption_title character varying,
    now_caption_text character varying,
    company_cards jsonb,
    founder_media_id bigint,
    founder_family_media_id bigint,
    current_terms_markdown text,
    current_privacy_markdown text,
    current_official_rules_markdown text,
    applicant_notice_version character varying,
    terms_updated_at timestamp(6) without time zone,
    privacy_updated_at timestamp(6) without time zone,
    applicant_privacy_notice_updated_at timestamp(6) without time zone,
    current_terms_updated_at timestamp(6) without time zone,
    current_privacy_updated_at timestamp(6) without time zone,
    current_official_rules_updated_at timestamp(6) without time zone,
    rewards_daily_points_cap integer,
    eeo_statement text,
    accommodation_contact character varying,
    current_support_email character varying,
    current_support_phone character varying,
    current_support_label character varying,
    rewards_visit_window_minutes integer DEFAULT 120 NOT NULL,
    rewards_visit_days_ahead integer DEFAULT 21 NOT NULL,
    rewards_visit_same_day boolean DEFAULT false NOT NULL,
    rewards_visit_lead_minutes integer DEFAULT 0 NOT NULL,
    rewards_missed_visit_policy character varying DEFAULT 'refund'::character varying NOT NULL,
    rewards_points_per_pack integer DEFAULT 10,
    CONSTRAINT site_settings_age_gate_copy_version_positive CHECK ((age_gate_copy_version >= 1)),
    CONSTRAINT site_settings_missed_visit_policy_valid CHECK (((rewards_missed_visit_policy)::text = ANY ((ARRAY['hold'::character varying, 'refund'::character varying])::text[]))),
    CONSTRAINT site_settings_points_per_pack_positive CHECK ((rewards_points_per_pack > 0)),
    CONSTRAINT site_settings_rewards_daily_points_cap_range CHECK (((rewards_daily_points_cap IS NULL) OR ((rewards_daily_points_cap >= 1) AND (rewards_daily_points_cap <= 1000000)))),
    CONSTRAINT site_settings_singleton_guard_true CHECK ((singleton_guard = true)),
    CONSTRAINT site_settings_visit_days_ahead_range CHECK (((rewards_visit_days_ahead >= 1) AND (rewards_visit_days_ahead <= 60))),
    CONSTRAINT site_settings_visit_lead_minutes_range CHECK (((rewards_visit_lead_minutes >= 0) AND (rewards_visit_lead_minutes <= 1440))),
    CONSTRAINT site_settings_visit_window_minutes_range CHECK ((((rewards_visit_window_minutes >= 30) AND (rewards_visit_window_minutes <= 480)) AND ((rewards_visit_window_minutes % 15) = 0)))
);


--
-- Name: site_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.site_settings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: site_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.site_settings_id_seq OWNED BY public.site_settings.id;


--
-- Name: sms_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sms_deliveries (
    id bigint NOT NULL,
    purpose character varying NOT NULL,
    idempotency_key character varying NOT NULL,
    provider character varying NOT NULL,
    phone_digest character varying NOT NULL,
    phone_last_four character varying NOT NULL,
    consumer_otp_challenge_id bigint,
    status character varying DEFAULT 'sending'::character varying NOT NULL,
    provider_message_id character varying,
    error_code character varying,
    sent_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT sms_deliveries_valid_purpose CHECK (((purpose)::text = ANY ((ARRAY['otp'::character varying, 'keyword_reply'::character varying])::text[]))),
    CONSTRAINT sms_deliveries_valid_status CHECK (((status)::text = ANY ((ARRAY['sending'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


--
-- Name: sms_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sms_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sms_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sms_deliveries_id_seq OWNED BY public.sms_deliveries.id;


--
-- Name: sms_inbound_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sms_inbound_messages (
    id bigint NOT NULL,
    provider character varying NOT NULL,
    provider_message_id character varying NOT NULL,
    keyword character varying NOT NULL,
    phone_digest character varying,
    received_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT sms_inbound_messages_valid_keyword CHECK (((keyword)::text = ANY ((ARRAY['stop'::character varying, 'help'::character varying, 'start'::character varying, 'other'::character varying])::text[])))
);


--
-- Name: sms_inbound_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sms_inbound_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sms_inbound_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sms_inbound_messages_id_seq OWNED BY public.sms_inbound_messages.id;


--
-- Name: sms_opt_outs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sms_opt_outs (
    id bigint NOT NULL,
    phone_digest character varying NOT NULL,
    inbound_keyword character varying,
    opted_out_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: sms_opt_outs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sms_opt_outs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sms_opt_outs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sms_opt_outs_id_seq OWNED BY public.sms_opt_outs.id;


--
-- Name: solid_queue_batch_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_batch_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    batch_id bigint NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_batch_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_batch_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_batch_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_batch_executions_id_seq OWNED BY public.solid_queue_batch_executions.id;


--
-- Name: solid_queue_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_batches (
    id bigint NOT NULL,
    active_job_batch_id character varying,
    description character varying,
    on_finish text,
    on_success text,
    on_failure text,
    metadata text,
    total_jobs integer DEFAULT 0 NOT NULL,
    completed_jobs integer DEFAULT 0 NOT NULL,
    failed_jobs integer DEFAULT 0 NOT NULL,
    enqueued_at timestamp(6) without time zone,
    finished_at timestamp(6) without time zone,
    failed_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_batches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_batches_id_seq OWNED BY public.solid_queue_batches.id;


--
-- Name: solid_queue_blocked_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_blocked_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    queue_name character varying NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    concurrency_key character varying NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_blocked_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_blocked_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_blocked_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_blocked_executions_id_seq OWNED BY public.solid_queue_blocked_executions.id;


--
-- Name: solid_queue_claimed_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_claimed_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    process_id bigint,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_claimed_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_claimed_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_claimed_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_claimed_executions_id_seq OWNED BY public.solid_queue_claimed_executions.id;


--
-- Name: solid_queue_failed_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_failed_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    error text,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_failed_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_failed_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_failed_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_failed_executions_id_seq OWNED BY public.solid_queue_failed_executions.id;


--
-- Name: solid_queue_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_jobs (
    id bigint NOT NULL,
    queue_name character varying NOT NULL,
    class_name character varying NOT NULL,
    arguments text,
    priority integer DEFAULT 0 NOT NULL,
    active_job_id character varying,
    scheduled_at timestamp(6) without time zone,
    finished_at timestamp(6) without time zone,
    concurrency_key character varying,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    batch_id bigint
);


--
-- Name: solid_queue_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_jobs_id_seq OWNED BY public.solid_queue_jobs.id;


--
-- Name: solid_queue_pauses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_pauses (
    id bigint NOT NULL,
    queue_name character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_pauses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_pauses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_pauses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_pauses_id_seq OWNED BY public.solid_queue_pauses.id;


--
-- Name: solid_queue_processes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_processes (
    id bigint NOT NULL,
    kind character varying NOT NULL,
    last_heartbeat_at timestamp(6) without time zone NOT NULL,
    supervisor_id bigint,
    pid integer NOT NULL,
    hostname character varying,
    metadata text,
    created_at timestamp(6) without time zone NOT NULL,
    name character varying NOT NULL
);


--
-- Name: solid_queue_processes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_processes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_processes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_processes_id_seq OWNED BY public.solid_queue_processes.id;


--
-- Name: solid_queue_ready_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_ready_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    queue_name character varying NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_ready_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_ready_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_ready_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_ready_executions_id_seq OWNED BY public.solid_queue_ready_executions.id;


--
-- Name: solid_queue_recurring_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_recurring_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    task_key character varying NOT NULL,
    run_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_recurring_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_recurring_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_recurring_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_recurring_executions_id_seq OWNED BY public.solid_queue_recurring_executions.id;


--
-- Name: solid_queue_recurring_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_recurring_tasks (
    id bigint NOT NULL,
    key character varying NOT NULL,
    schedule character varying NOT NULL,
    command character varying(2048),
    class_name character varying,
    arguments text,
    queue_name character varying,
    priority integer DEFAULT 0,
    static boolean DEFAULT true NOT NULL,
    description text,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_recurring_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_recurring_tasks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_recurring_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_recurring_tasks_id_seq OWNED BY public.solid_queue_recurring_tasks.id;


--
-- Name: solid_queue_scheduled_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_scheduled_executions (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    queue_name character varying NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    scheduled_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_scheduled_executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_scheduled_executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_scheduled_executions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_scheduled_executions_id_seq OWNED BY public.solid_queue_scheduled_executions.id;


--
-- Name: solid_queue_semaphores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.solid_queue_semaphores (
    id bigint NOT NULL,
    key character varying NOT NULL,
    value integer DEFAULT 1 NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL
);


--
-- Name: solid_queue_semaphores_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.solid_queue_semaphores_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: solid_queue_semaphores_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.solid_queue_semaphores_id_seq OWNED BY public.solid_queue_semaphores.id;


--
-- Name: staff_role_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_role_assignments (
    id bigint NOT NULL,
    staff_user_id bigint NOT NULL,
    branch_id bigint,
    pickup_store_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    staff_role_id bigint NOT NULL,
    CONSTRAINT staff_role_assignments_single_scope CHECK (((branch_id IS NULL) OR (pickup_store_id IS NULL)))
);


--
-- Name: staff_role_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.staff_role_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_role_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.staff_role_assignments_id_seq OWNED BY public.staff_role_assignments.id;


--
-- Name: staff_role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_role_permissions (
    id bigint NOT NULL,
    staff_role_id bigint NOT NULL,
    permission_key character varying NOT NULL,
    level character varying NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT staff_role_permissions_valid_level CHECK (((level)::text = ANY ((ARRAY['view'::character varying, 'manage'::character varying])::text[])))
);


--
-- Name: staff_role_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.staff_role_permissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_role_permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.staff_role_permissions_id_seq OWNED BY public.staff_role_permissions.id;


--
-- Name: staff_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_roles (
    id bigint NOT NULL,
    slug character varying NOT NULL,
    name character varying NOT NULL,
    description text,
    built_in boolean DEFAULT false NOT NULL,
    is_owner boolean DEFAULT false NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT staff_roles_name_length CHECK (((char_length(btrim((name)::text)) >= 1) AND (char_length(btrim((name)::text)) <= 80))),
    CONSTRAINT staff_roles_owner_is_built_in CHECK (((NOT is_owner) OR built_in)),
    CONSTRAINT staff_roles_slug_format CHECK (((slug)::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: staff_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.staff_roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.staff_roles_id_seq OWNED BY public.staff_roles.id;


--
-- Name: staff_security_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_security_settings (
    id bigint NOT NULL,
    singleton_guard boolean DEFAULT true NOT NULL,
    require_staff_mfa boolean DEFAULT false NOT NULL,
    updated_by_staff_user_id bigint,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    CONSTRAINT staff_security_settings_singleton_guard_true CHECK ((singleton_guard = true))
);


--
-- Name: staff_security_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.staff_security_settings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_security_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.staff_security_settings_id_seq OWNED BY public.staff_security_settings.id;


--
-- Name: staff_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_users (
    id bigint NOT NULL,
    clerk_user_id character varying,
    email character varying NOT NULL,
    full_name character varying NOT NULL,
    invited_at timestamp(6) without time zone,
    invited_by_staff_user_id bigint,
    mfa_verified_at timestamp(6) without time zone,
    deactivated_at timestamp(6) without time zone,
    created_at timestamp(6) without time zone NOT NULL,
    updated_at timestamp(6) without time zone NOT NULL,
    clerk_invitation_id character varying,
    welcomed_at timestamp(6) without time zone
);


--
-- Name: staff_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.staff_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.staff_users_id_seq OWNED BY public.staff_users.id;


--
-- Name: throttle_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.throttle_counters (
    id character varying(64) NOT NULL,
    hits bigint NOT NULL,
    expires_at timestamp(6) without time zone NOT NULL
);


--
-- Name: announcements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements ALTER COLUMN id SET DEFAULT nextval('public.announcements_id_seq'::regclass);


--
-- Name: application_form_templates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_form_templates ALTER COLUMN id SET DEFAULT nextval('public.application_form_templates_id_seq'::regclass);


--
-- Name: audit_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs ALTER COLUMN id SET DEFAULT nextval('public.audit_logs_id_seq'::regclass);


--
-- Name: branches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches ALTER COLUMN id SET DEFAULT nextval('public.branches_id_seq'::regclass);


--
-- Name: brand_categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_categories ALTER COLUMN id SET DEFAULT nextval('public.brand_categories_id_seq'::regclass);


--
-- Name: brands id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands ALTER COLUMN id SET DEFAULT nextval('public.brands_id_seq'::regclass);


--
-- Name: community_initiatives id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.community_initiatives ALTER COLUMN id SET DEFAULT nextval('public.community_initiatives_id_seq'::regclass);


--
-- Name: consent_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_events ALTER COLUMN id SET DEFAULT nextval('public.consent_events_id_seq'::regclass);


--
-- Name: consumer_accounts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_accounts ALTER COLUMN id SET DEFAULT nextval('public.consumer_accounts_id_seq'::regclass);


--
-- Name: consumer_email_guards id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_email_guards ALTER COLUMN id SET DEFAULT nextval('public.consumer_email_guards_id_seq'::regclass);


--
-- Name: consumer_otp_challenges id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_otp_challenges ALTER COLUMN id SET DEFAULT nextval('public.consumer_otp_challenges_id_seq'::regclass);


--
-- Name: consumer_phone_guards id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_phone_guards ALTER COLUMN id SET DEFAULT nextval('public.consumer_phone_guards_id_seq'::regclass);


--
-- Name: consumer_refresh_tokens id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_refresh_tokens ALTER COLUMN id SET DEFAULT nextval('public.consumer_refresh_tokens_id_seq'::regclass);


--
-- Name: consumer_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_sessions ALTER COLUMN id SET DEFAULT nextval('public.consumer_sessions_id_seq'::regclass);


--
-- Name: contact_desks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_desks ALTER COLUMN id SET DEFAULT nextval('public.contact_desks_id_seq'::regclass);


--
-- Name: curated_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.curated_events ALTER COLUMN id SET DEFAULT nextval('public.curated_events_id_seq'::regclass);


--
-- Name: debounce_tokens id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debounce_tokens ALTER COLUMN id SET DEFAULT nextval('public.debounce_tokens_id_seq'::regclass);


--
-- Name: email_campaign_recipients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients ALTER COLUMN id SET DEFAULT nextval('public.email_campaign_recipients_id_seq'::regclass);


--
-- Name: email_campaigns id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns ALTER COLUMN id SET DEFAULT nextval('public.email_campaigns_id_seq'::regclass);


--
-- Name: external_event_snapshots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_event_snapshots ALTER COLUMN id SET DEFAULT nextval('public.external_event_snapshots_id_seq'::regclass);


--
-- Name: hero_mosaic_tiles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hero_mosaic_tiles ALTER COLUMN id SET DEFAULT nextval('public.hero_mosaic_tiles_id_seq'::regclass);


--
-- Name: history_milestones id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.history_milestones ALTER COLUMN id SET DEFAULT nextval('public.history_milestones_id_seq'::regclass);


--
-- Name: inquiries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiries ALTER COLUMN id SET DEFAULT nextval('public.inquiries_id_seq'::regclass);


--
-- Name: inquiry_notes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiry_notes ALTER COLUMN id SET DEFAULT nextval('public.inquiry_notes_id_seq'::regclass);


--
-- Name: job_application_documents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_application_documents ALTER COLUMN id SET DEFAULT nextval('public.job_application_documents_id_seq'::regclass);


--
-- Name: job_applications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_applications ALTER COLUMN id SET DEFAULT nextval('public.job_applications_id_seq'::regclass);


--
-- Name: job_postings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_postings ALTER COLUMN id SET DEFAULT nextval('public.job_postings_id_seq'::regclass);


--
-- Name: leadership_profiles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leadership_profiles ALTER COLUMN id SET DEFAULT nextval('public.leadership_profiles_id_seq'::regclass);


--
-- Name: legacy_reward_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_reward_batches ALTER COLUMN id SET DEFAULT nextval('public.legacy_reward_batches_id_seq'::regclass);


--
-- Name: legacy_reward_codes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_reward_codes ALTER COLUMN id SET DEFAULT nextval('public.legacy_reward_codes_id_seq'::regclass);


--
-- Name: media_assets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets ALTER COLUMN id SET DEFAULT nextval('public.media_assets_id_seq'::regclass);


--
-- Name: notification_deliveries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries ALTER COLUMN id SET DEFAULT nextval('public.notification_deliveries_id_seq'::regclass);


--
-- Name: notification_recipients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_recipients ALTER COLUMN id SET DEFAULT nextval('public.notification_recipients_id_seq'::regclass);


--
-- Name: notify_interests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notify_interests ALTER COLUMN id SET DEFAULT nextval('public.notify_interests_id_seq'::regclass);


--
-- Name: outbound_clicks id; Type: DEFAULT; Schema: public; Owner: -
--
-- Name: media_uploads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_uploads ALTER COLUMN id SET DEFAULT nextval('public.media_uploads_id_seq'::regclass);


--

ALTER TABLE ONLY public.outbound_clicks ALTER COLUMN id SET DEFAULT nextval('public.outbound_clicks_id_seq'::regclass);


--
-- Name: member_list_entries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_list_entries ALTER COLUMN id SET DEFAULT nextval('public.member_list_entries_id_seq'::regclass);


--
-- Name: member_lists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_lists ALTER COLUMN id SET DEFAULT nextval('public.member_lists_id_seq'::regclass);


--
-- Name: pending_uploads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_uploads ALTER COLUMN id SET DEFAULT nextval('public.pending_uploads_id_seq'::regclass);


--
-- Name: pickup_stores id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pickup_stores ALTER COLUMN id SET DEFAULT nextval('public.pickup_stores_id_seq'::regclass);


--
-- Name: platform_runtime_markers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_runtime_markers ALTER COLUMN id SET DEFAULT nextval('public.platform_runtime_markers_id_seq'::regclass);


--
-- Name: promotion_brands id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_brands ALTER COLUMN id SET DEFAULT nextval('public.promotion_brands_id_seq'::regclass);


--
-- Name: promotions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions ALTER COLUMN id SET DEFAULT nextval('public.promotions_id_seq'::regclass);


--
-- Name: resend_webhook_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resend_webhook_events ALTER COLUMN id SET DEFAULT nextval('public.resend_webhook_events_id_seq'::regclass);


--
-- Name: reward_categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_categories ALTER COLUMN id SET DEFAULT nextval('public.reward_categories_id_seq'::regclass);


--
-- Name: reward_drawing_winners id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners ALTER COLUMN id SET DEFAULT nextval('public.reward_drawing_winners_id_seq'::regclass);


--
-- Name: reward_item_categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_item_categories ALTER COLUMN id SET DEFAULT nextval('public.reward_item_categories_id_seq'::regclass);


--
-- Name: reward_import_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_import_members ALTER COLUMN id SET DEFAULT nextval('public.reward_import_members_id_seq'::regclass);


--
-- Name: reward_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items ALTER COLUMN id SET DEFAULT nextval('public.reward_items_id_seq'::regclass);


--
-- Name: reward_ledger_entries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_ledger_entries ALTER COLUMN id SET DEFAULT nextval('public.reward_ledger_entries_id_seq'::regclass);


--
-- Name: reward_qr_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_batches ALTER COLUMN id SET DEFAULT nextval('public.reward_qr_batches_id_seq'::regclass);


--
-- Name: reward_qr_codes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_codes ALTER COLUMN id SET DEFAULT nextval('public.reward_qr_codes_id_seq'::regclass);


--
-- Name: reward_redemptions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions ALTER COLUMN id SET DEFAULT nextval('public.reward_redemptions_id_seq'::regclass);


--
-- Name: sample_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sample_records ALTER COLUMN id SET DEFAULT nextval('public.sample_records_id_seq'::regclass);


--
-- Name: service_markets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_markets ALTER COLUMN id SET DEFAULT nextval('public.service_markets_id_seq'::regclass);


--
-- Name: site_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings ALTER COLUMN id SET DEFAULT nextval('public.site_settings_id_seq'::regclass);


--
-- Name: sms_deliveries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_deliveries ALTER COLUMN id SET DEFAULT nextval('public.sms_deliveries_id_seq'::regclass);


--
-- Name: sms_inbound_messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_inbound_messages ALTER COLUMN id SET DEFAULT nextval('public.sms_inbound_messages_id_seq'::regclass);


--
-- Name: sms_opt_outs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_opt_outs ALTER COLUMN id SET DEFAULT nextval('public.sms_opt_outs_id_seq'::regclass);


--
-- Name: solid_queue_batch_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_batch_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_batch_executions_id_seq'::regclass);


--
-- Name: solid_queue_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_batches ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_batches_id_seq'::regclass);


--
-- Name: solid_queue_blocked_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_blocked_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_blocked_executions_id_seq'::regclass);


--
-- Name: solid_queue_claimed_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_claimed_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_claimed_executions_id_seq'::regclass);


--
-- Name: solid_queue_failed_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_failed_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_failed_executions_id_seq'::regclass);


--
-- Name: solid_queue_jobs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_jobs ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_jobs_id_seq'::regclass);


--
-- Name: solid_queue_pauses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_pauses ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_pauses_id_seq'::regclass);


--
-- Name: solid_queue_processes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_processes ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_processes_id_seq'::regclass);


--
-- Name: solid_queue_ready_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_ready_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_ready_executions_id_seq'::regclass);


--
-- Name: solid_queue_recurring_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_recurring_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_recurring_executions_id_seq'::regclass);


--
-- Name: solid_queue_recurring_tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_recurring_tasks ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_recurring_tasks_id_seq'::regclass);


--
-- Name: solid_queue_scheduled_executions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_scheduled_executions ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_scheduled_executions_id_seq'::regclass);


--
-- Name: solid_queue_semaphores id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_semaphores ALTER COLUMN id SET DEFAULT nextval('public.solid_queue_semaphores_id_seq'::regclass);


--
-- Name: staff_role_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_assignments ALTER COLUMN id SET DEFAULT nextval('public.staff_role_assignments_id_seq'::regclass);


--
-- Name: staff_role_permissions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_permissions ALTER COLUMN id SET DEFAULT nextval('public.staff_role_permissions_id_seq'::regclass);


--
-- Name: staff_roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_roles ALTER COLUMN id SET DEFAULT nextval('public.staff_roles_id_seq'::regclass);


--
-- Name: staff_security_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_security_settings ALTER COLUMN id SET DEFAULT nextval('public.staff_security_settings_id_seq'::regclass);


--
-- Name: staff_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_users ALTER COLUMN id SET DEFAULT nextval('public.staff_users_id_seq'::regclass);


--
-- Name: announcements announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_pkey PRIMARY KEY (id);


--
-- Name: application_form_templates application_form_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_form_templates
    ADD CONSTRAINT application_form_templates_pkey PRIMARY KEY (id);


--
-- Name: ar_internal_metadata ar_internal_metadata_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ar_internal_metadata
    ADD CONSTRAINT ar_internal_metadata_pkey PRIMARY KEY (key);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: branches branches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_pkey PRIMARY KEY (id);


--
-- Name: brand_categories brand_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_categories
    ADD CONSTRAINT brand_categories_pkey PRIMARY KEY (id);


--
-- Name: brands brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_pkey PRIMARY KEY (id);


--
-- Name: community_initiatives community_initiatives_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.community_initiatives
    ADD CONSTRAINT community_initiatives_pkey PRIMARY KEY (id);


--
-- Name: consent_events consent_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_events
    ADD CONSTRAINT consent_events_pkey PRIMARY KEY (id);


--
-- Name: consumer_accounts consumer_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_accounts
    ADD CONSTRAINT consumer_accounts_pkey PRIMARY KEY (id);


--
-- Name: consumer_email_guards consumer_email_guards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_email_guards
    ADD CONSTRAINT consumer_email_guards_pkey PRIMARY KEY (id);


--
-- Name: consumer_otp_challenges consumer_otp_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_otp_challenges
    ADD CONSTRAINT consumer_otp_challenges_pkey PRIMARY KEY (id);


--
-- Name: consumer_phone_guards consumer_phone_guards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_phone_guards
    ADD CONSTRAINT consumer_phone_guards_pkey PRIMARY KEY (id);


--
-- Name: consumer_refresh_tokens consumer_refresh_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_refresh_tokens
    ADD CONSTRAINT consumer_refresh_tokens_pkey PRIMARY KEY (id);


--
-- Name: consumer_sessions consumer_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_sessions
    ADD CONSTRAINT consumer_sessions_pkey PRIMARY KEY (id);


--
-- Name: contact_desks contact_desks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_desks
    ADD CONSTRAINT contact_desks_pkey PRIMARY KEY (id);


--
-- Name: curated_events curated_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.curated_events
    ADD CONSTRAINT curated_events_pkey PRIMARY KEY (id);


--
-- Name: debounce_tokens debounce_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debounce_tokens
    ADD CONSTRAINT debounce_tokens_pkey PRIMARY KEY (id);


--
-- Name: email_campaign_recipients email_campaign_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT email_campaign_recipients_pkey PRIMARY KEY (id);


--
-- Name: email_campaigns email_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_pkey PRIMARY KEY (id);


--
-- Name: external_event_snapshots external_event_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_event_snapshots
    ADD CONSTRAINT external_event_snapshots_pkey PRIMARY KEY (id);


--
-- Name: hero_mosaic_tiles hero_mosaic_tiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hero_mosaic_tiles
    ADD CONSTRAINT hero_mosaic_tiles_pkey PRIMARY KEY (id);


--
-- Name: history_milestones history_milestones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.history_milestones
    ADD CONSTRAINT history_milestones_pkey PRIMARY KEY (id);


--
-- Name: inquiries inquiries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiries
    ADD CONSTRAINT inquiries_pkey PRIMARY KEY (id);


--
-- Name: inquiry_notes inquiry_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiry_notes
    ADD CONSTRAINT inquiry_notes_pkey PRIMARY KEY (id);


--
-- Name: job_application_documents job_application_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_application_documents
    ADD CONSTRAINT job_application_documents_pkey PRIMARY KEY (id);


--
-- Name: job_applications job_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_applications
    ADD CONSTRAINT job_applications_pkey PRIMARY KEY (id);


--
-- Name: job_postings job_postings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_postings
    ADD CONSTRAINT job_postings_pkey PRIMARY KEY (id);


--
-- Name: leadership_profiles leadership_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leadership_profiles
    ADD CONSTRAINT leadership_profiles_pkey PRIMARY KEY (id);


--
-- Name: legacy_reward_batches legacy_reward_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_reward_batches
    ADD CONSTRAINT legacy_reward_batches_pkey PRIMARY KEY (id);


--
-- Name: legacy_reward_codes legacy_reward_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_reward_codes
    ADD CONSTRAINT legacy_reward_codes_pkey PRIMARY KEY (id);


--
-- Name: media_assets media_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_pkey PRIMARY KEY (id);


--
-- Name: notification_deliveries notification_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_pkey PRIMARY KEY (id);


--
-- Name: notification_recipients notification_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_recipients
    ADD CONSTRAINT notification_recipients_pkey PRIMARY KEY (id);


--
-- Name: notify_interests notify_interests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notify_interests
    ADD CONSTRAINT notify_interests_pkey PRIMARY KEY (id);


--
-- Name: outbound_clicks outbound_clicks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--
-- Name: media_uploads media_uploads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_uploads
    ADD CONSTRAINT media_uploads_pkey PRIMARY KEY (id);


--

ALTER TABLE ONLY public.outbound_clicks
    ADD CONSTRAINT outbound_clicks_pkey PRIMARY KEY (id);


--
-- Name: member_list_entries member_list_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_list_entries
    ADD CONSTRAINT member_list_entries_pkey PRIMARY KEY (id);


--
-- Name: member_lists member_lists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_lists
    ADD CONSTRAINT member_lists_pkey PRIMARY KEY (id);


--
-- Name: pending_uploads pending_uploads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_uploads
    ADD CONSTRAINT pending_uploads_pkey PRIMARY KEY (id);


--
-- Name: pickup_stores pickup_stores_name_length; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.pickup_stores
    ADD CONSTRAINT pickup_stores_name_length CHECK (((char_length((name)::text) >= 1) AND (char_length((name)::text) <= 120))) NOT VALID;


--
-- Name: pickup_stores pickup_stores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pickup_stores
    ADD CONSTRAINT pickup_stores_pkey PRIMARY KEY (id);


--
-- Name: platform_runtime_markers platform_runtime_markers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_runtime_markers
    ADD CONSTRAINT platform_runtime_markers_pkey PRIMARY KEY (id);


--
-- Name: promotion_brands promotion_brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_brands
    ADD CONSTRAINT promotion_brands_pkey PRIMARY KEY (id);


--
-- Name: promotions promotions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions
    ADD CONSTRAINT promotions_pkey PRIMARY KEY (id);


--
-- Name: resend_webhook_events resend_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resend_webhook_events
    ADD CONSTRAINT resend_webhook_events_pkey PRIMARY KEY (id);


--
-- Name: reward_categories reward_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_categories
    ADD CONSTRAINT reward_categories_pkey PRIMARY KEY (id);


--
-- Name: reward_drawing_winners reward_drawing_winners_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT reward_drawing_winners_pkey PRIMARY KEY (id);


--
-- Name: reward_item_categories reward_item_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_item_categories
    ADD CONSTRAINT reward_item_categories_pkey PRIMARY KEY (id);


--
-- Name: reward_import_members reward_import_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_import_members
    ADD CONSTRAINT reward_import_members_pkey PRIMARY KEY (id);


--
-- Name: reward_items reward_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT reward_items_pkey PRIMARY KEY (id);


--
-- Name: reward_ledger_entries reward_ledger_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_ledger_entries
    ADD CONSTRAINT reward_ledger_entries_pkey PRIMARY KEY (id);


--
-- Name: reward_qr_batches reward_qr_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_batches
    ADD CONSTRAINT reward_qr_batches_pkey PRIMARY KEY (id);


--
-- Name: reward_qr_codes reward_qr_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_codes
    ADD CONSTRAINT reward_qr_codes_pkey PRIMARY KEY (id);


--
-- Name: reward_redemptions reward_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT reward_redemptions_pkey PRIMARY KEY (id);


--
-- Name: sample_records sample_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sample_records
    ADD CONSTRAINT sample_records_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: service_markets service_markets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_markets
    ADD CONSTRAINT service_markets_pkey PRIMARY KEY (id);


--
-- Name: site_settings site_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT site_settings_pkey PRIMARY KEY (id);


--
-- Name: sms_deliveries sms_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_deliveries
    ADD CONSTRAINT sms_deliveries_pkey PRIMARY KEY (id);


--
-- Name: sms_inbound_messages sms_inbound_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_inbound_messages
    ADD CONSTRAINT sms_inbound_messages_pkey PRIMARY KEY (id);


--
-- Name: sms_opt_outs sms_opt_outs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_opt_outs
    ADD CONSTRAINT sms_opt_outs_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_batch_executions solid_queue_batch_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_batch_executions
    ADD CONSTRAINT solid_queue_batch_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_batches solid_queue_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_batches
    ADD CONSTRAINT solid_queue_batches_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_blocked_executions solid_queue_blocked_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_blocked_executions
    ADD CONSTRAINT solid_queue_blocked_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_claimed_executions solid_queue_claimed_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_claimed_executions
    ADD CONSTRAINT solid_queue_claimed_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_failed_executions solid_queue_failed_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_failed_executions
    ADD CONSTRAINT solid_queue_failed_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_jobs solid_queue_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_jobs
    ADD CONSTRAINT solid_queue_jobs_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_pauses solid_queue_pauses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_pauses
    ADD CONSTRAINT solid_queue_pauses_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_processes solid_queue_processes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_processes
    ADD CONSTRAINT solid_queue_processes_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_ready_executions solid_queue_ready_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_ready_executions
    ADD CONSTRAINT solid_queue_ready_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_recurring_executions solid_queue_recurring_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_recurring_executions
    ADD CONSTRAINT solid_queue_recurring_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_recurring_tasks solid_queue_recurring_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_recurring_tasks
    ADD CONSTRAINT solid_queue_recurring_tasks_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_scheduled_executions solid_queue_scheduled_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_scheduled_executions
    ADD CONSTRAINT solid_queue_scheduled_executions_pkey PRIMARY KEY (id);


--
-- Name: solid_queue_semaphores solid_queue_semaphores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_semaphores
    ADD CONSTRAINT solid_queue_semaphores_pkey PRIMARY KEY (id);


--
-- Name: staff_role_assignments staff_role_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_assignments
    ADD CONSTRAINT staff_role_assignments_pkey PRIMARY KEY (id);


--
-- Name: staff_role_permissions staff_role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_permissions
    ADD CONSTRAINT staff_role_permissions_pkey PRIMARY KEY (id);


--
-- Name: staff_roles staff_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_roles
    ADD CONSTRAINT staff_roles_pkey PRIMARY KEY (id);


--
-- Name: staff_security_settings staff_security_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_security_settings
    ADD CONSTRAINT staff_security_settings_pkey PRIMARY KEY (id);


--
-- Name: staff_users staff_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_users
    ADD CONSTRAINT staff_users_pkey PRIMARY KEY (id);


--
-- Name: throttle_counters throttle_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.throttle_counters
    ADD CONSTRAINT throttle_counters_pkey PRIMARY KEY (id);


--
-- Name: idx_on_consumer_account_id_reward_item_id_ecb67a2a8d; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_on_consumer_account_id_reward_item_id_ecb67a2a8d ON public.reward_redemptions USING btree (consumer_account_id, reward_item_id);


--
-- Name: idx_on_email_campaign_id_status_90909c2255; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_on_email_campaign_id_status_90909c2255 ON public.email_campaign_recipients USING btree (email_campaign_id, status);


--
-- Name: idx_on_member_list_id_consumer_account_id_622f8c4a0d; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_on_member_list_id_consumer_account_id_622f8c4a0d ON public.member_list_entries USING btree (member_list_id, consumer_account_id);


--
-- Name: idx_on_target_type_target_id_clicked_at_539941e77a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_on_target_type_target_id_clicked_at_539941e77a ON public.outbound_clicks USING btree (target_type, target_id, clicked_at);


--
-- Name: index_announcements_on_active_window; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_announcements_on_active_window ON public.announcements USING btree (active, starts_at, ends_at);


--
-- Name: index_announcements_on_branch_and_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_announcements_on_branch_and_active ON public.announcements USING btree (branch_id, active);


--
-- Name: index_announcements_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_announcements_on_branch_id ON public.announcements USING btree (branch_id);


--
-- Name: index_application_form_templates_on_branch_and_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_application_form_templates_on_branch_and_active ON public.application_form_templates USING btree (branch_id, active);


--
-- Name: index_application_form_templates_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_application_form_templates_on_branch_id ON public.application_form_templates USING btree (branch_id);


--
-- Name: index_application_form_templates_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_application_form_templates_on_slug ON public.application_form_templates USING btree (slug);


--
-- Name: index_audit_logs_on_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_audit_logs_on_action ON public.audit_logs USING btree (action);


--
-- Name: index_audit_logs_on_actor_action_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_audit_logs_on_actor_action_created_at ON public.audit_logs USING btree (actor_staff_user_id, action, created_at);


--
-- Name: index_audit_logs_on_actor_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_audit_logs_on_actor_staff_user_id ON public.audit_logs USING btree (actor_staff_user_id);


--
-- Name: index_audit_logs_on_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_audit_logs_on_created_at ON public.audit_logs USING btree (created_at);


--
-- Name: index_audit_logs_on_restock_request_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_audit_logs_on_restock_request_key ON public.audit_logs USING btree (target_id, ((metadata_json ->> 'request_key'::text))) WHERE (((action)::text = 'reward_item.restocked'::text) AND ((target_type)::text = 'RewardItem'::text) AND (metadata_json ? 'request_key'::text));


--
-- Name: index_audit_logs_on_target_type_and_target_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_audit_logs_on_target_type_and_target_id ON public.audit_logs USING btree (target_type, target_id);


--
-- Name: index_branches_on_active_sort_order_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_branches_on_active_sort_order_id ON public.branches USING btree (active, sort_order, id);


--
-- Name: index_branches_on_crest_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_branches_on_crest_media_id ON public.branches USING btree (crest_media_id);


--
-- Name: index_branches_on_hero_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_branches_on_hero_media_id ON public.branches USING btree (hero_media_id);


--
-- Name: index_branches_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_branches_on_slug ON public.branches USING btree (slug);


--
-- Name: index_brand_categories_on_active_sort_order_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brand_categories_on_active_sort_order_id ON public.brand_categories USING btree (active, sort_order, id);


--
-- Name: index_brand_categories_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_brand_categories_on_slug ON public.brand_categories USING btree (slug);


--
-- Name: index_brands_on_active_category_sort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brands_on_active_category_sort ON public.brands USING btree (active, brand_category_id, sort_order, id);


--
-- Name: index_brands_on_active_new_until; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brands_on_active_new_until ON public.brands USING btree (active, new_until);


--
-- Name: index_brands_on_brand_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brands_on_brand_category_id ON public.brands USING btree (brand_category_id);


--
-- Name: index_brands_on_hero_media_asset_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brands_on_hero_media_asset_id ON public.brands USING btree (hero_media_asset_id);


--
-- Name: index_brands_on_logo_media_asset_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brands_on_logo_media_asset_id ON public.brands USING btree (logo_media_asset_id);


--
-- Name: index_brands_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_brands_on_slug ON public.brands USING btree (slug);


--
-- Name: index_brands_on_tobacco_corporate_only; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_brands_on_tobacco_corporate_only ON public.brands USING btree (is_tobacco_corporate_only);


--
-- Name: index_community_initiatives_active_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_community_initiatives_active_order ON public.community_initiatives USING btree (active, sort_order, id);


--
-- Name: index_community_initiatives_on_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_community_initiatives_on_media_id ON public.community_initiatives USING btree (media_id);


--
-- Name: index_community_initiatives_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_community_initiatives_on_slug ON public.community_initiatives USING btree (slug);


--
-- Name: index_consent_events_on_account; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consent_events_on_account ON public.consent_events USING btree (consumer_account_id, channel, occurred_at, id);


--
-- Name: index_consent_events_on_contact; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consent_events_on_contact ON public.consent_events USING btree (channel, contact_hmac, occurred_at, id);


--
-- Name: index_consumer_accounts_on_email_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_accounts_on_email_digest ON public.consumer_accounts USING btree (email_digest) WHERE (email_digest IS NOT NULL);


--
-- Name: index_consumer_accounts_on_email_only_sign_in; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_accounts_on_email_only_sign_in ON public.consumer_accounts USING btree (email_digest) WHERE ((phone_e164 IS NULL) AND ((status)::text <> 'closed'::text));


--
-- Name: index_consumer_accounts_on_phone_e164; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_accounts_on_phone_e164 ON public.consumer_accounts USING btree (phone_e164) WHERE (phone_e164 IS NOT NULL);


--
-- Name: index_consumer_accounts_on_public_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_accounts_on_public_reference ON public.consumer_accounts USING btree (public_reference);


--
-- Name: index_consumer_accounts_on_status_and_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_accounts_on_status_and_created_at ON public.consumer_accounts USING btree (status, created_at);


--
-- Name: index_consumer_accounts_on_suspended_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_accounts_on_suspended_by_staff_user_id ON public.consumer_accounts USING btree (suspended_by_staff_user_id) WHERE (suspended_by_staff_user_id IS NOT NULL);


--
-- Name: index_consumer_email_guards_on_email_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_email_guards_on_email_digest ON public.consumer_email_guards USING btree (email_digest);


--
-- Name: index_consumer_otp_challenges_on_consumed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_otp_challenges_on_consumed_at ON public.consumer_otp_challenges USING btree (consumed_at);


--
-- Name: index_consumer_otp_challenges_on_consumer_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_otp_challenges_on_consumer_account_id ON public.consumer_otp_challenges USING btree (consumer_account_id);


--
-- Name: index_consumer_otp_challenges_on_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_otp_challenges_on_expires_at ON public.consumer_otp_challenges USING btree (expires_at);


--
-- Name: index_consumer_otp_challenges_on_phone_e164_and_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_otp_challenges_on_phone_e164_and_created_at ON public.consumer_otp_challenges USING btree (phone_e164, created_at);


--
-- Name: index_consumer_phone_guards_on_phone_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_phone_guards_on_phone_digest ON public.consumer_phone_guards USING btree (phone_digest);


--
-- Name: index_consumer_phone_guards_on_updated_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_phone_guards_on_updated_at ON public.consumer_phone_guards USING btree (updated_at);


--
-- Name: index_consumer_refresh_tokens_on_session_and_generation; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_refresh_tokens_on_session_and_generation ON public.consumer_refresh_tokens USING btree (consumer_session_id, generation);


--
-- Name: index_consumer_refresh_tokens_on_token_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_refresh_tokens_on_token_digest ON public.consumer_refresh_tokens USING btree (token_digest);


--
-- Name: index_consumer_refresh_tokens_one_current_per_session; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_refresh_tokens_one_current_per_session ON public.consumer_refresh_tokens USING btree (consumer_session_id) WHERE (superseded_at IS NULL);


--
-- Name: index_consumer_sessions_on_consumer_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_sessions_on_consumer_account_id ON public.consumer_sessions USING btree (consumer_account_id);


--
-- Name: index_consumer_sessions_on_public_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_consumer_sessions_on_public_id ON public.consumer_sessions USING btree (public_id);


--
-- Name: index_consumer_sessions_on_refresh_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_sessions_on_refresh_expires_at ON public.consumer_sessions USING btree (refresh_expires_at);


--
-- Name: index_consumer_sessions_on_revoked_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_consumer_sessions_on_revoked_at ON public.consumer_sessions USING btree (revoked_at);


--
-- Name: index_contact_desks_on_active_and_branch_id_and_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_contact_desks_on_active_and_branch_id_and_position ON public.contact_desks USING btree (active, branch_id, "position");


--
-- Name: index_contact_desks_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_contact_desks_on_branch_id ON public.contact_desks USING btree (branch_id);


--
-- Name: index_contact_desks_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_contact_desks_on_slug ON public.contact_desks USING btree (slug);


--
-- Name: index_curated_events_active_scope_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_curated_events_active_scope_start ON public.curated_events USING btree (active, site_scope, starts_at);


--
-- Name: index_curated_events_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_curated_events_on_branch_id ON public.curated_events USING btree (branch_id);


--
-- Name: index_curated_events_on_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_curated_events_on_media_id ON public.curated_events USING btree (media_id);


--
-- Name: index_curated_events_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_curated_events_on_slug ON public.curated_events USING btree (slug);


--
-- Name: index_debounce_tokens_on_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_debounce_tokens_on_key ON public.debounce_tokens USING btree (key);


--
-- Name: index_email_campaign_recipients_cap; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_email_campaign_recipients_cap ON public.email_campaign_recipients USING btree (consumer_account_id, claimed_at);


--
-- Name: index_email_campaign_recipients_on_link_token_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_email_campaign_recipients_on_link_token_digest ON public.email_campaign_recipients USING btree (link_token_digest) WHERE (link_token_digest IS NOT NULL);


--
-- Name: index_email_campaign_recipients_on_provider_message_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_email_campaign_recipients_on_provider_message_id ON public.email_campaign_recipients USING btree (provider_message_id) WHERE (provider_message_id IS NOT NULL);


--
-- Name: index_email_campaign_recipients_one_per_member; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_email_campaign_recipients_one_per_member ON public.email_campaign_recipients USING btree (email_campaign_id, consumer_account_id);


--
-- Name: index_email_campaigns_on_created_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_email_campaigns_on_created_by_staff_user_id ON public.email_campaigns USING btree (created_by_staff_user_id);


--
-- Name: index_email_campaigns_on_status_and_scheduled_for; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_email_campaigns_on_status_and_scheduled_for ON public.email_campaigns USING btree (status, scheduled_for);


--
-- Name: index_external_event_snapshots_on_curated_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_external_event_snapshots_on_curated_event_id ON public.external_event_snapshots USING btree (curated_event_id);


--
-- Name: index_external_event_snapshots_on_decided_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_external_event_snapshots_on_decided_by_staff_user_id ON public.external_event_snapshots USING btree (decided_by_staff_user_id);


--
-- Name: index_external_event_snapshots_on_source_and_external_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_external_event_snapshots_on_source_and_external_id ON public.external_event_snapshots USING btree (source, external_id);


--
-- Name: index_external_event_snapshots_on_status_and_starts_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_external_event_snapshots_on_status_and_starts_at ON public.external_event_snapshots USING btree (status, starts_at);


--
-- Name: index_hero_mosaic_tiles_on_media_asset_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_hero_mosaic_tiles_on_media_asset_unique ON public.hero_mosaic_tiles USING btree (media_asset_id);


--
-- Name: index_hero_mosaic_tiles_on_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_hero_mosaic_tiles_on_sort_order ON public.hero_mosaic_tiles USING btree (sort_order);


--
-- Name: index_history_milestones_on_active_and_sort_order_and_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_history_milestones_on_active_and_sort_order_and_id ON public.history_milestones USING btree (active, sort_order, id);


--
-- Name: index_history_milestones_on_era_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_history_milestones_on_era_slug ON public.history_milestones USING btree (era_slug);


--
-- Name: index_history_milestones_on_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_history_milestones_on_media_id ON public.history_milestones USING btree (media_id);


--
-- Name: index_history_milestones_on_photo_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_history_milestones_on_photo_media_id ON public.history_milestones USING btree (photo_media_id);


--
-- Name: index_inquiries_due_for_retention; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_inquiries_due_for_retention ON public.inquiries USING btree (closed_at) WHERE ((anonymized_at IS NULL) AND (legal_hold_at IS NULL));


--
-- Name: index_inquiries_on_assigned_to_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_inquiries_on_assigned_to_staff_user_id ON public.inquiries USING btree (assigned_to_staff_user_id);


--
-- Name: index_inquiries_on_branch_status_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_inquiries_on_branch_status_created_at ON public.inquiries USING btree (branch_id, status, created_at);


--
-- Name: index_inquiries_on_kind_and_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_inquiries_on_kind_and_status ON public.inquiries USING btree (kind, status);


--
-- Name: index_inquiries_on_public_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_inquiries_on_public_reference ON public.inquiries USING btree (public_reference);


--
-- Name: index_inquiry_notes_on_author_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_inquiry_notes_on_author_staff_user_id ON public.inquiry_notes USING btree (author_staff_user_id);


--
-- Name: index_inquiry_notes_on_inquiry_id_and_created_at_and_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_inquiry_notes_on_inquiry_id_and_created_at_and_id ON public.inquiry_notes USING btree (inquiry_id, created_at, id);


--
-- Name: index_job_application_documents_on_app_and_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_application_documents_on_app_and_created ON public.job_application_documents USING btree (job_application_id, created_at);


--
-- Name: index_job_application_documents_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_application_documents_on_branch_id ON public.job_application_documents USING btree (branch_id);


--
-- Name: index_job_application_documents_on_job_application_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_application_documents_on_job_application_id ON public.job_application_documents USING btree (job_application_id);


--
-- Name: index_job_application_documents_on_storage_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_job_application_documents_on_storage_key ON public.job_application_documents USING btree (storage_key);


--
-- Name: index_job_applications_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_branch_id ON public.job_applications USING btree (branch_id);


--
-- Name: index_job_applications_on_branch_status_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_branch_status_created ON public.job_applications USING btree (branch_id, status, created_at);


--
-- Name: index_job_applications_on_entered_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_entered_by_staff_user_id ON public.job_applications USING btree (entered_by_staff_user_id);


--
-- Name: index_job_applications_on_job_posting_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_job_posting_id ON public.job_applications USING btree (job_posting_id);


--
-- Name: index_job_applications_on_posting_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_posting_created ON public.job_applications USING btree (job_posting_id, created_at);


--
-- Name: index_job_applications_on_public_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_job_applications_on_public_reference ON public.job_applications USING btree (public_reference);


--
-- Name: index_job_applications_on_retention_purge; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_retention_purge ON public.job_applications USING btree (retain_until, legal_hold_at);


--
-- Name: index_job_applications_on_reviewed_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_reviewed_by_staff_user_id ON public.job_applications USING btree (reviewed_by_staff_user_id);


--
-- Name: index_job_applications_on_source_and_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_applications_on_source_and_created_at ON public.job_applications USING btree (source, created_at);


--
-- Name: index_job_postings_on_application_form_template_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_postings_on_application_form_template_id ON public.job_postings USING btree (application_form_template_id);


--
-- Name: index_job_postings_on_branch_and_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_postings_on_branch_and_status ON public.job_postings USING btree (branch_id, status);


--
-- Name: index_job_postings_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_postings_on_branch_id ON public.job_postings USING btree (branch_id);


--
-- Name: index_job_postings_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_job_postings_on_slug ON public.job_postings USING btree (slug);


--
-- Name: index_job_postings_on_status_sort_order_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_job_postings_on_status_sort_order_id ON public.job_postings USING btree (status, sort_order, id);


--
-- Name: index_leadership_profiles_on_active_and_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_leadership_profiles_on_active_and_position ON public.leadership_profiles USING btree (active, "position");


--
-- Name: index_leadership_profiles_on_photo_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_leadership_profiles_on_photo_media_id ON public.leadership_profiles USING btree (photo_media_id);


--
-- Name: index_leadership_profiles_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_leadership_profiles_on_slug ON public.leadership_profiles USING btree (slug);


--
-- Name: index_legacy_reward_batches_on_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_legacy_reward_batches_on_reference ON public.legacy_reward_batches USING btree (reference);


--
-- Name: index_legacy_reward_codes_on_code_hmac_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_legacy_reward_codes_on_code_hmac_hash ON public.legacy_reward_codes USING btree (code_hmac_hash);


--
-- Name: index_legacy_reward_codes_on_legacy_reward_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_legacy_reward_codes_on_legacy_reward_batch_id ON public.legacy_reward_codes USING btree (legacy_reward_batch_id);


--
-- Name: index_media_assets_on_license_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_assets_on_license_status ON public.media_assets USING btree (license_status);


--
-- Name: index_media_assets_on_object_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_media_assets_on_object_key ON public.media_assets USING btree (object_key);


--
-- Name: index_media_assets_on_usage_scope; Type: INDEX; Schema: public; Owner: -
--
-- Name: index_media_assets_on_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_assets_on_status ON public.media_assets USING btree (status);


--
-- Name: index_media_assets_on_supplier_approved_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_assets_on_supplier_approved_by_staff_user_id ON public.media_assets USING btree (supplier_approved_by_staff_user_id);


--
-- Name: index_media_assets_on_uploaded_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_assets_on_uploaded_by_staff_user_id ON public.media_assets USING btree (uploaded_by_staff_user_id);


--

CREATE INDEX index_media_assets_on_usage_scope ON public.media_assets USING btree (usage_scope);


--
-- Name: index_notification_deliveries_member_emails; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_deliveries_member_emails ON public.notification_deliveries USING btree (alert_kind, subject_id, created_at) WHERE ((alert_kind)::text = ANY ((ARRAY['email_confirmation'::character varying, 'notify_me'::character varying])::text[]));


--
-- Name: index_notification_deliveries_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_deliveries_on_branch_id ON public.notification_deliveries USING btree (branch_id);


--
-- Name: index_notification_deliveries_on_kind_subject_and_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_deliveries_on_kind_subject_and_id ON public.notification_deliveries USING btree (alert_kind, subject_id, id);


--
-- Name: index_notification_deliveries_on_status_and_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_deliveries_on_status_and_created_at ON public.notification_deliveries USING btree (status, created_at);


--
-- Name: index_notification_deliveries_on_subject_type_and_subject_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_deliveries_on_subject_type_and_subject_id ON public.notification_deliveries USING btree (subject_type, subject_id);


--
-- Name: index_notification_recipients_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_recipients_on_branch_id ON public.notification_recipients USING btree (branch_id);


--
-- Name: index_notification_recipients_on_created_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notification_recipients_on_created_by_staff_user_id ON public.notification_recipients USING btree (created_by_staff_user_id);


--
-- Name: index_notification_recipients_unique_route; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_notification_recipients_unique_route ON public.notification_recipients USING btree (alert_kind, team, branch_id, email) NULLS NOT DISTINCT;


--
-- Name: index_notify_interests_on_account; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notify_interests_on_account ON public.notify_interests USING btree (consumer_account_id, notified_at);


--
-- Name: index_notify_interests_one_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_notify_interests_one_active ON public.notify_interests USING btree (consumer_account_id, target_type, target_id) WHERE ((notified_at IS NULL) AND (cancelled_at IS NULL));


--
-- Name: index_notify_interests_told; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notify_interests_told ON public.notify_interests USING btree (target_type, target_id, notified_at) WHERE (notified_at IS NOT NULL);


--
-- Name: index_notify_interests_waiting; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_notify_interests_waiting ON public.notify_interests USING btree (target_type, target_id) WHERE ((notified_at IS NULL) AND (cancelled_at IS NULL));


--
-- Name: index_pending_uploads_on_consumed_by_job_application_id; Type: INDEX; Schema: public; Owner: -
--
-- Name: index_media_uploads_on_incoming_object_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_media_uploads_on_incoming_object_key ON public.media_uploads USING btree (incoming_object_key);


--
-- Name: index_media_uploads_on_media_asset_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_uploads_on_media_asset_id ON public.media_uploads USING btree (media_asset_id);


--
-- Name: index_media_uploads_on_public_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_media_uploads_on_public_id ON public.media_uploads USING btree (public_id);


--
-- Name: index_media_uploads_on_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_uploads_on_staff_user_id ON public.media_uploads USING btree (staff_user_id);


--
-- Name: index_media_uploads_on_status_and_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_media_uploads_on_status_and_expires_at ON public.media_uploads USING btree (status, expires_at);


--

CREATE INDEX index_pending_uploads_on_consumed_by_job_application_id ON public.pending_uploads USING btree (consumed_by_job_application_id);


--
-- Name: index_member_list_entries_on_consumer_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_member_list_entries_on_consumer_account_id ON public.member_list_entries USING btree (consumer_account_id);


--
-- Name: index_member_lists_on_created_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_member_lists_on_created_by_staff_user_id ON public.member_lists USING btree (created_by_staff_user_id);


--
-- Name: index_pending_uploads_on_incoming_object_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_pending_uploads_on_incoming_object_key ON public.pending_uploads USING btree (incoming_object_key);


--
-- Name: index_pending_uploads_on_job_posting_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_pending_uploads_on_job_posting_id ON public.pending_uploads USING btree (job_posting_id);


--
-- Name: index_pending_uploads_on_status_and_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_pending_uploads_on_status_and_expires_at ON public.pending_uploads USING btree (status, expires_at);


--
-- Name: index_pending_uploads_on_token_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_pending_uploads_on_token_digest ON public.pending_uploads USING btree (token_digest);


--
-- Name: index_pickup_stores_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_pickup_stores_on_slug ON public.pickup_stores USING btree (slug);


--
-- Name: index_platform_runtime_markers_on_singleton_guard; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_platform_runtime_markers_on_singleton_guard ON public.platform_runtime_markers USING btree (singleton_guard);


--
-- Name: index_promotion_brands_on_brand_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_promotion_brands_on_brand_id ON public.promotion_brands USING btree (brand_id);


--
-- Name: index_promotion_brands_on_promotion_id_and_brand_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_promotion_brands_on_promotion_id_and_brand_id ON public.promotion_brands USING btree (promotion_id, brand_id);


--
-- Name: index_promotions_on_active_and_ends_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_promotions_on_active_and_ends_at ON public.promotions USING btree (active, ends_at);


--
-- Name: index_promotions_on_created_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_promotions_on_created_by_staff_user_id ON public.promotions USING btree (created_by_staff_user_id);


--
-- Name: index_promotions_on_hero_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_promotions_on_hero_media_id ON public.promotions USING btree (hero_media_id);


--
-- Name: index_promotions_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_promotions_on_slug ON public.promotions USING btree (slug);


--
-- Name: index_promotions_on_updated_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_promotions_on_updated_by_staff_user_id ON public.promotions USING btree (updated_by_staff_user_id);


--
-- Name: index_resend_webhook_events_on_received_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_resend_webhook_events_on_received_at ON public.resend_webhook_events USING btree (received_at);


--
-- Name: index_resend_webhook_events_on_svix_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_resend_webhook_events_on_svix_id ON public.resend_webhook_events USING btree (svix_id);


--
-- Name: index_reward_categories_on_active_and_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_categories_on_active_and_sort_order ON public.reward_categories USING btree (active, sort_order);


--
-- Name: index_reward_categories_on_lower_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_categories_on_lower_name ON public.reward_categories USING btree (lower((name)::text));


--
-- Name: index_reward_categories_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_categories_on_slug ON public.reward_categories USING btree (slug);


--
-- Name: index_reward_categories_one_system; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_categories_one_system ON public.reward_categories USING btree (system) WHERE system;


--
-- Name: index_reward_drawing_winners_on_consumer_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_drawing_winners_on_consumer_account_id ON public.reward_drawing_winners USING btree (consumer_account_id);


--
-- Name: index_reward_drawing_winners_on_replaces_winner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_drawing_winners_on_replaces_winner_id ON public.reward_drawing_winners USING btree (replaces_winner_id) WHERE (replaces_winner_id IS NOT NULL);


--
-- Name: index_reward_drawing_winners_on_reward_redemption_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_drawing_winners_on_reward_redemption_id ON public.reward_drawing_winners USING btree (reward_redemption_id);


--
-- Name: index_reward_drawing_winners_one_current_per_place; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_drawing_winners_one_current_per_place ON public.reward_drawing_winners USING btree (reward_item_id, "position") WHERE ((status)::text = 'won'::text);


--
-- Name: index_reward_drawing_winners_one_win_per_member; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_drawing_winners_one_win_per_member ON public.reward_drawing_winners USING btree (reward_item_id, consumer_account_id);


--
-- Name: index_reward_item_categories_on_reward_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_item_categories_on_reward_category_id ON public.reward_item_categories USING btree (reward_category_id);


--
-- Name: index_reward_item_categories_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_item_categories_unique ON public.reward_item_categories USING btree (reward_item_id, reward_category_id);


--
-- Name: index_reward_items_on_active_and_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_items_on_active_and_position ON public.reward_items USING btree (active, "position");


--
-- Name: index_reward_items_on_brand_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_items_on_brand_id ON public.reward_items USING btree (brand_id);


--
-- Name: index_reward_items_on_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_items_on_category_id ON public.reward_items USING btree (category_id);


--
-- Name: index_reward_items_on_created_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_items_on_created_by_staff_user_id ON public.reward_items USING btree (created_by_staff_user_id);


--
-- Name: index_reward_items_on_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_items_on_media_id ON public.reward_items USING btree (media_id);


--
-- Name: index_reward_items_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_items_on_slug ON public.reward_items USING btree (slug);


--
-- Name: index_reward_items_on_updated_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_items_on_updated_by_staff_user_id ON public.reward_items USING btree (updated_by_staff_user_id);


--
-- Name: index_reward_import_members_on_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_import_members_on_batch_id ON public.reward_import_members USING btree (batch_id);


--
-- Name: index_reward_import_members_on_consumer_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_import_members_on_consumer_account_id ON public.reward_import_members USING btree (consumer_account_id);


--
-- Name: index_reward_import_members_on_source_and_legacy_member_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_import_members_on_source_and_legacy_member_id ON public.reward_import_members USING btree (source, legacy_member_id);


--
-- Name: index_reward_ledger_entries_on_adjusted_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_ledger_entries_on_adjusted_by_staff_user_id ON public.reward_ledger_entries USING btree (adjusted_by_staff_user_id) WHERE (adjusted_by_staff_user_id IS NOT NULL);


--
-- Name: index_reward_ledger_entries_on_consumer_account_id_and_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_ledger_entries_on_consumer_account_id_and_id ON public.reward_ledger_entries USING btree (consumer_account_id, id);


--
-- Name: index_reward_ledger_entries_on_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_ledger_entries_on_idempotency_key ON public.reward_ledger_entries USING btree (idempotency_key);


--
-- Name: index_reward_ledger_entries_one_per_qr_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_ledger_entries_one_per_qr_code ON public.reward_ledger_entries USING btree (reward_qr_code_id) WHERE (reward_qr_code_id IS NOT NULL);


--
-- Name: index_reward_ledger_entries_one_per_redemption_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_ledger_entries_one_per_redemption_kind ON public.reward_ledger_entries USING btree (reward_redemption_id, entry_kind) WHERE (reward_redemption_id IS NOT NULL);


--
-- Name: index_reward_qr_batches_on_brand_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_batches_on_brand_id ON public.reward_qr_batches USING btree (brand_id);


--
-- Name: index_reward_qr_batches_on_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_batches_on_created_at ON public.reward_qr_batches USING btree (created_at);


--
-- Name: index_reward_qr_batches_on_created_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_batches_on_created_by_staff_user_id ON public.reward_qr_batches USING btree (created_by_staff_user_id);


--
-- Name: index_reward_qr_batches_on_print_downloaded_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_batches_on_print_downloaded_by_staff_user_id ON public.reward_qr_batches USING btree (print_downloaded_by_staff_user_id);


--
-- Name: index_reward_qr_batches_on_public_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_qr_batches_on_public_reference ON public.reward_qr_batches USING btree (public_reference);


--
-- Name: index_reward_qr_batches_on_voided_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_batches_on_voided_by_staff_user_id ON public.reward_qr_batches USING btree (voided_by_staff_user_id);


--
-- Name: index_reward_qr_batches_with_print_file; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_batches_with_print_file ON public.reward_qr_batches USING btree (print_status) WHERE (print_storage_key IS NOT NULL);


--
-- Name: index_reward_qr_codes_claimed_by_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_codes_claimed_by_batch ON public.reward_qr_codes USING btree (reward_qr_batch_id, claimed_at) WHERE (claimed_at IS NOT NULL);


--
-- Name: index_reward_qr_codes_on_claimed_by_consumer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_qr_codes_on_claimed_by_consumer_id ON public.reward_qr_codes USING btree (claimed_by_consumer_id);


--
-- Name: index_reward_qr_codes_on_code_hmac_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_qr_codes_on_code_hmac_hash ON public.reward_qr_codes USING btree (code_hmac_hash);


--
-- Name: index_reward_qr_codes_on_reward_qr_batch_id_and_serial; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_qr_codes_on_reward_qr_batch_id_and_serial ON public.reward_qr_codes USING btree (reward_qr_batch_id, serial);


--
-- Name: index_reward_redemptions_on_cancelled_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_cancelled_by_staff_user_id ON public.reward_redemptions USING btree (cancelled_by_staff_user_id);


--
-- Name: index_reward_redemptions_on_confirmation_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_redemptions_on_confirmation_code ON public.reward_redemptions USING btree (confirmation_code);


--
-- Name: index_reward_redemptions_on_consumer_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_consumer_account_id ON public.reward_redemptions USING btree (consumer_account_id);


--
-- Name: index_reward_redemptions_on_created_at_id_desc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_created_at_id_desc ON public.reward_redemptions USING btree (created_at DESC, id DESC);


--
-- Name: index_reward_redemptions_on_dispatched_by_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_dispatched_by_id ON public.reward_redemptions USING btree (dispatched_by_id) WHERE (dispatched_by_id IS NOT NULL);


--
-- Name: index_reward_redemptions_on_id_checked_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_id_checked_by_staff_user_id ON public.reward_redemptions USING btree (id_checked_by_staff_user_id);


--
-- Name: index_reward_redemptions_on_no_show_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_no_show_by_staff_user_id ON public.reward_redemptions USING btree (no_show_by_staff_user_id);


--
-- Name: index_reward_redemptions_on_pickup_store_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_pickup_store_id ON public.reward_redemptions USING btree (pickup_store_id);


--
-- Name: index_reward_redemptions_on_refunded_ledger_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_redemptions_on_refunded_ledger_entry_id ON public.reward_redemptions USING btree (refunded_ledger_entry_id) WHERE (refunded_ledger_entry_id IS NOT NULL);


--
-- Name: index_reward_redemptions_on_reward_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_reward_item_id ON public.reward_redemptions USING btree (reward_item_id);


--
-- Name: index_reward_redemptions_on_status_and_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_status_and_expires_at ON public.reward_redemptions USING btree (status, expires_at);


--
-- Name: index_reward_redemptions_on_store_status_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_reward_redemptions_on_store_status_date ON public.reward_redemptions USING btree (pickup_store_id, status, pickup_date);


--
-- Name: index_reward_redemptions_one_live_prize_pickup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_redemptions_one_live_prize_pickup ON public.reward_redemptions USING btree (reward_drawing_winner_id) WHERE ((reward_drawing_winner_id IS NOT NULL) AND ((status)::text = ANY ((ARRAY['pending_pickup'::character varying, 'fulfilled'::character varying])::text[])));


--
-- Name: index_reward_redemptions_one_per_request_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_reward_redemptions_one_per_request_key ON public.reward_redemptions USING btree (consumer_account_id, request_key) WHERE (request_key IS NOT NULL);


--
-- Name: index_sample_records_on_record_type_and_record_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_sample_records_on_record_type_and_record_id ON public.sample_records USING btree (record_type, record_id);


--
-- Name: index_service_markets_on_branch_active_sort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_service_markets_on_branch_active_sort ON public.service_markets USING btree (serving_branch_id, active, sort_order);


--
-- Name: index_service_markets_on_region_group; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_service_markets_on_region_group ON public.service_markets USING btree (region_group);


--
-- Name: index_service_markets_on_serving_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_service_markets_on_serving_branch_id ON public.service_markets USING btree (serving_branch_id);


--
-- Name: index_service_markets_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_service_markets_on_slug ON public.service_markets USING btree (slug);


--
-- Name: index_site_settings_on_brands_door_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_brands_door_media_id ON public.site_settings USING btree (brands_door_media_id);


--
-- Name: index_site_settings_on_founder_family_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_founder_family_media_id ON public.site_settings USING btree (founder_family_media_id);


--
-- Name: index_site_settings_on_founder_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_founder_media_id ON public.site_settings USING btree (founder_media_id);


--
-- Name: index_site_settings_on_hero_mosaic_target_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_hero_mosaic_target_media_id ON public.site_settings USING btree (hero_mosaic_target_media_id);


--
-- Name: index_site_settings_on_hero_now_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_hero_now_media_id ON public.site_settings USING btree (hero_now_media_id);


--
-- Name: index_site_settings_on_hero_then_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_hero_then_media_id ON public.site_settings USING btree (hero_then_media_id);


--
-- Name: index_site_settings_on_singleton_guard; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_site_settings_on_singleton_guard ON public.site_settings USING btree (singleton_guard);


--
-- Name: index_site_settings_on_team_media_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_site_settings_on_team_media_id ON public.site_settings USING btree (team_media_id);


--
-- Name: index_sms_deliveries_on_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_sms_deliveries_on_created_at ON public.sms_deliveries USING btree (created_at);


--
-- Name: index_sms_deliveries_on_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_sms_deliveries_on_idempotency_key ON public.sms_deliveries USING btree (idempotency_key);


--
-- Name: index_sms_deliveries_on_provider_message_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_sms_deliveries_on_provider_message_id ON public.sms_deliveries USING btree (provider_message_id);


--
-- Name: index_sms_inbound_messages_on_provider_and_provider_message_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_sms_inbound_messages_on_provider_and_provider_message_id ON public.sms_inbound_messages USING btree (provider, provider_message_id);


--
-- Name: index_sms_inbound_messages_on_received_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_sms_inbound_messages_on_received_at ON public.sms_inbound_messages USING btree (received_at);


--
-- Name: index_sms_opt_outs_on_phone_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_sms_opt_outs_on_phone_digest ON public.sms_opt_outs USING btree (phone_digest);


--
-- Name: index_solid_queue_batch_executions_on_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_batch_executions_on_batch_id ON public.solid_queue_batch_executions USING btree (batch_id);


--
-- Name: index_solid_queue_batch_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_batch_executions_on_job_id ON public.solid_queue_batch_executions USING btree (job_id);


--
-- Name: index_solid_queue_batches_on_active_job_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_batches_on_active_job_batch_id ON public.solid_queue_batches USING btree (active_job_batch_id);


--
-- Name: index_solid_queue_batches_on_finished_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_batches_on_finished_at ON public.solid_queue_batches USING btree (finished_at);


--
-- Name: index_solid_queue_blocked_executions_for_maintenance; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_blocked_executions_for_maintenance ON public.solid_queue_blocked_executions USING btree (expires_at, concurrency_key);


--
-- Name: index_solid_queue_blocked_executions_for_release; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_blocked_executions_for_release ON public.solid_queue_blocked_executions USING btree (concurrency_key, priority, job_id);


--
-- Name: index_solid_queue_blocked_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_blocked_executions_on_job_id ON public.solid_queue_blocked_executions USING btree (job_id);


--
-- Name: index_solid_queue_claimed_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_claimed_executions_on_job_id ON public.solid_queue_claimed_executions USING btree (job_id);


--
-- Name: index_solid_queue_claimed_executions_on_process_id_and_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_claimed_executions_on_process_id_and_job_id ON public.solid_queue_claimed_executions USING btree (process_id, job_id);


--
-- Name: index_solid_queue_dispatch_all; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_dispatch_all ON public.solid_queue_scheduled_executions USING btree (scheduled_at, priority, job_id);


--
-- Name: index_solid_queue_failed_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_failed_executions_on_job_id ON public.solid_queue_failed_executions USING btree (job_id);


--
-- Name: index_solid_queue_jobs_for_alerting; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_jobs_for_alerting ON public.solid_queue_jobs USING btree (scheduled_at, finished_at);


--
-- Name: index_solid_queue_jobs_for_filtering; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_jobs_for_filtering ON public.solid_queue_jobs USING btree (queue_name, finished_at);


--
-- Name: index_solid_queue_jobs_on_active_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_jobs_on_active_job_id ON public.solid_queue_jobs USING btree (active_job_id);


--
-- Name: index_solid_queue_jobs_on_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_jobs_on_batch_id ON public.solid_queue_jobs USING btree (batch_id);


--
-- Name: index_solid_queue_jobs_on_class_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_jobs_on_class_name ON public.solid_queue_jobs USING btree (class_name);


--
-- Name: index_solid_queue_jobs_on_finished_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_jobs_on_finished_at ON public.solid_queue_jobs USING btree (finished_at);


--
-- Name: index_solid_queue_pauses_on_queue_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_pauses_on_queue_name ON public.solid_queue_pauses USING btree (queue_name);


--
-- Name: index_solid_queue_poll_all; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_poll_all ON public.solid_queue_ready_executions USING btree (priority, job_id);


--
-- Name: index_solid_queue_poll_by_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_poll_by_queue ON public.solid_queue_ready_executions USING btree (queue_name, priority, job_id);


--
-- Name: index_solid_queue_processes_on_last_heartbeat_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_processes_on_last_heartbeat_at ON public.solid_queue_processes USING btree (last_heartbeat_at);


--
-- Name: index_solid_queue_processes_on_name_and_supervisor_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_processes_on_name_and_supervisor_id ON public.solid_queue_processes USING btree (name, supervisor_id);


--
-- Name: index_solid_queue_processes_on_supervisor_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_processes_on_supervisor_id ON public.solid_queue_processes USING btree (supervisor_id);


--
-- Name: index_solid_queue_ready_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_ready_executions_on_job_id ON public.solid_queue_ready_executions USING btree (job_id);


--
-- Name: index_solid_queue_recurring_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_recurring_executions_on_job_id ON public.solid_queue_recurring_executions USING btree (job_id);


--
-- Name: index_solid_queue_recurring_executions_on_task_key_and_run_at; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_recurring_executions_on_task_key_and_run_at ON public.solid_queue_recurring_executions USING btree (task_key, run_at);


--
-- Name: index_solid_queue_recurring_tasks_on_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_recurring_tasks_on_key ON public.solid_queue_recurring_tasks USING btree (key);


--
-- Name: index_solid_queue_recurring_tasks_on_static; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_recurring_tasks_on_static ON public.solid_queue_recurring_tasks USING btree (static);


--
-- Name: index_solid_queue_scheduled_executions_on_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_scheduled_executions_on_job_id ON public.solid_queue_scheduled_executions USING btree (job_id);


--
-- Name: index_solid_queue_semaphores_on_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_semaphores_on_expires_at ON public.solid_queue_semaphores USING btree (expires_at);


--
-- Name: index_solid_queue_semaphores_on_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_solid_queue_semaphores_on_key ON public.solid_queue_semaphores USING btree (key);


--
-- Name: index_solid_queue_semaphores_on_key_and_value; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_solid_queue_semaphores_on_key_and_value ON public.solid_queue_semaphores USING btree (key, value);


--
-- Name: index_staff_role_assignments_on_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_staff_role_assignments_on_branch_id ON public.staff_role_assignments USING btree (branch_id);


--
-- Name: index_staff_role_assignments_on_pickup_store_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_staff_role_assignments_on_pickup_store_id ON public.staff_role_assignments USING btree (pickup_store_id);


--
-- Name: index_staff_role_assignments_on_staff_role_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_staff_role_assignments_on_staff_role_id ON public.staff_role_assignments USING btree (staff_role_id);


--
-- Name: index_staff_role_assignments_on_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_staff_role_assignments_on_staff_user_id ON public.staff_role_assignments USING btree (staff_user_id);


--
-- Name: index_staff_role_assignments_unique_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_role_assignments_unique_scope ON public.staff_role_assignments USING btree (staff_user_id, staff_role_id, COALESCE(branch_id, (0)::bigint), COALESCE(pickup_store_id, (0)::bigint));


--
-- Name: index_staff_role_permissions_unique_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_role_permissions_unique_key ON public.staff_role_permissions USING btree (staff_role_id, permission_key);


--
-- Name: index_staff_roles_on_lower_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_roles_on_lower_name ON public.staff_roles USING btree (lower((name)::text));


--
-- Name: index_staff_roles_on_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_roles_on_slug ON public.staff_roles USING btree (slug);


--
-- Name: index_staff_roles_single_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_roles_single_owner ON public.staff_roles USING btree (is_owner) WHERE is_owner;


--
-- Name: index_staff_security_settings_on_singleton_guard; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_security_settings_on_singleton_guard ON public.staff_security_settings USING btree (singleton_guard);


--
-- Name: index_staff_security_settings_on_updated_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_staff_security_settings_on_updated_by_staff_user_id ON public.staff_security_settings USING btree (updated_by_staff_user_id);


--
-- Name: index_staff_users_on_clerk_invitation_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_users_on_clerk_invitation_id ON public.staff_users USING btree (clerk_invitation_id);


--
-- Name: index_staff_users_on_clerk_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_users_on_clerk_user_id ON public.staff_users USING btree (clerk_user_id);


--
-- Name: index_staff_users_on_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX index_staff_users_on_email ON public.staff_users USING btree (email);


--
-- Name: index_staff_users_on_invited_by_staff_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_staff_users_on_invited_by_staff_user_id ON public.staff_users USING btree (invited_by_staff_user_id);


--
-- Name: index_throttle_counters_on_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX index_throttle_counters_on_expires_at ON public.throttle_counters USING btree (expires_at);


--
-- Name: audit_logs audit_logs_immutable_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_logs_immutable_trigger BEFORE DELETE OR UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_logs_mutation();


--
-- Name: audit_logs audit_logs_no_truncate_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_logs_no_truncate_trigger BEFORE TRUNCATE ON public.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_logs_mutation();


--
-- Name: consent_events consent_events_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER consent_events_append_only BEFORE DELETE OR UPDATE ON public.consent_events FOR EACH ROW EXECUTE FUNCTION public.protect_consent_events();


--
-- Name: consent_events consent_events_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER consent_events_no_truncate BEFORE TRUNCATE ON public.consent_events FOR EACH STATEMENT EXECUTE FUNCTION public.protect_consent_events();


--
-- Name: brands enforce_brand_category_compliance; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_brand_category_compliance BEFORE INSERT OR UPDATE ON public.brands FOR EACH ROW EXECUTE FUNCTION public.enforce_brand_category_compliance();


--
-- Name: promotion_brands enforce_promotion_brand_not_tobacco; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_promotion_brand_not_tobacco BEFORE INSERT OR UPDATE OF brand_id ON public.promotion_brands FOR EACH ROW EXECUTE FUNCTION public.enforce_promotion_brand_not_tobacco();


--
-- Name: reward_items enforce_reward_item_brand_not_tobacco; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_reward_item_brand_not_tobacco BEFORE INSERT OR UPDATE OF brand_id ON public.reward_items FOR EACH ROW EXECUTE FUNCTION public.enforce_reward_item_brand_not_tobacco();


--
-- Name: reward_qr_batches enforce_reward_qr_batch_brand_not_tobacco; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_reward_qr_batch_brand_not_tobacco BEFORE INSERT OR UPDATE OF brand_id ON public.reward_qr_batches FOR EACH ROW EXECUTE FUNCTION public.enforce_reward_qr_batch_brand_not_tobacco();


--
-- Name: inquiry_notes inquiry_notes_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inquiry_notes_append_only BEFORE DELETE OR UPDATE ON public.inquiry_notes FOR EACH ROW EXECUTE FUNCTION public.protect_inquiry_notes();


--
-- Name: inquiry_notes inquiry_notes_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inquiry_notes_no_truncate BEFORE TRUNCATE ON public.inquiry_notes FOR EACH STATEMENT EXECUTE FUNCTION public.protect_inquiry_notes();


--
-- Name: platform_runtime_markers platform_runtime_markers_immutable_env_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_runtime_markers_immutable_env_trigger BEFORE UPDATE OF platform_environment ON public.platform_runtime_markers FOR EACH ROW EXECUTE FUNCTION public.prevent_platform_environment_mutation();


--
-- Name: platform_runtime_markers platform_runtime_markers_no_delete_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_runtime_markers_no_delete_trigger BEFORE DELETE ON public.platform_runtime_markers FOR EACH ROW EXECUTE FUNCTION public.prevent_protected_platform_marker_delete();


--
-- Name: platform_runtime_markers platform_runtime_markers_no_truncate_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_runtime_markers_no_truncate_trigger BEFORE TRUNCATE ON public.platform_runtime_markers FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_protected_platform_marker_truncate();


--
-- Name: brands prevent_promotion_brand_tobacco_reclassification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_promotion_brand_tobacco_reclassification BEFORE UPDATE OF brand_category_id, is_tobacco_corporate_only ON public.brands FOR EACH ROW EXECUTE FUNCTION public.prevent_promotion_brand_tobacco_reclassification();


--
-- Name: brand_categories prevent_promotion_category_tobacco_reclassification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_promotion_category_tobacco_reclassification BEFORE UPDATE OF slug ON public.brand_categories FOR EACH ROW EXECUTE FUNCTION public.prevent_promotion_category_tobacco_reclassification();


--
-- Name: brands prevent_reward_item_brand_tobacco_reclassification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_reward_item_brand_tobacco_reclassification BEFORE UPDATE OF brand_category_id, is_tobacco_corporate_only ON public.brands FOR EACH ROW EXECUTE FUNCTION public.prevent_reward_item_brand_tobacco_reclassification();


--
-- Name: brand_categories prevent_reward_item_category_tobacco_reclassification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_reward_item_category_tobacco_reclassification BEFORE UPDATE OF slug ON public.brand_categories FOR EACH ROW EXECUTE FUNCTION public.prevent_reward_item_category_tobacco_reclassification();


--
-- Name: brands prevent_reward_qr_brand_tobacco_reclassification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_reward_qr_brand_tobacco_reclassification BEFORE UPDATE OF brand_category_id, is_tobacco_corporate_only ON public.brands FOR EACH ROW EXECUTE FUNCTION public.prevent_reward_qr_brand_tobacco_reclassification();


--
-- Name: brand_categories prevent_reward_qr_category_tobacco_reclassification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_reward_qr_category_tobacco_reclassification BEFORE UPDATE OF slug ON public.brand_categories FOR EACH ROW EXECUTE FUNCTION public.prevent_reward_qr_category_tobacco_reclassification();


--
-- Name: reward_qr_codes protect_reward_qr_code_claims; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER protect_reward_qr_code_claims BEFORE UPDATE ON public.reward_qr_codes FOR EACH ROW EXECUTE FUNCTION public.protect_reward_qr_code_claims();


--
-- Name: reward_categories reward_categories_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reward_categories_guard BEFORE DELETE OR UPDATE ON public.reward_categories FOR EACH ROW EXECUTE FUNCTION public.guard_reward_category();


--
-- Name: reward_item_categories reward_item_categories_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reward_item_categories_guard BEFORE INSERT OR UPDATE ON public.reward_item_categories FOR EACH ROW EXECUTE FUNCTION public.guard_reward_item_category();


--
-- Name: reward_items reward_items_sync_also_in; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reward_items_sync_also_in AFTER INSERT OR UPDATE OF also_in_categories, category, category_id ON public.reward_items FOR EACH ROW EXECUTE FUNCTION public.sync_reward_item_also_in();


--
-- Name: reward_items reward_items_sync_category; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reward_items_sync_category BEFORE INSERT OR UPDATE OF category, category_id ON public.reward_items FOR EACH ROW EXECUTE FUNCTION public.sync_reward_item_category();


--
-- Name: reward_ledger_entries reward_ledger_entries_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reward_ledger_entries_append_only BEFORE DELETE OR UPDATE ON public.reward_ledger_entries FOR EACH ROW EXECUTE FUNCTION public.protect_reward_ledger_entries();


--
-- Name: reward_ledger_entries reward_ledger_entries_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reward_ledger_entries_no_truncate BEFORE TRUNCATE ON public.reward_ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION public.protect_reward_ledger_entries();


--
-- Name: staff_role_assignments staff_role_assignments_owner_scope; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER staff_role_assignments_owner_scope BEFORE INSERT OR UPDATE ON public.staff_role_assignments FOR EACH ROW EXECUTE FUNCTION public.enforce_staff_owner_assignment_scope();


--
-- Name: staff_role_permissions staff_role_permissions_not_on_owner; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER staff_role_permissions_not_on_owner BEFORE INSERT OR UPDATE ON public.staff_role_permissions FOR EACH ROW EXECUTE FUNCTION public.prevent_staff_owner_role_permissions();


--
-- Name: staff_roles staff_roles_identity_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER staff_roles_identity_immutable BEFORE UPDATE ON public.staff_roles FOR EACH ROW EXECUTE FUNCTION public.prevent_staff_role_identity_change();


--
-- Name: reward_qr_batches fk_rails_09975ce5de; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_batches
    ADD CONSTRAINT fk_rails_09975ce5de FOREIGN KEY (print_downloaded_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: notification_deliveries fk_rails_4093b7c8fb; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT fk_rails_4093b7c8fb FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE SET NULL;


--
-- Name: notification_recipients fk_rails_3b054066a6; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_recipients
    ADD CONSTRAINT fk_rails_3b054066a6 FOREIGN KEY (created_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: notification_recipients fk_rails_bd78aed71a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_recipients
    ADD CONSTRAINT fk_rails_bd78aed71a FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE CASCADE;


--
-- Name: site_settings fk_rails_00c0e9ef66; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_00c0e9ef66 FOREIGN KEY (hero_mosaic_target_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: job_application_documents fk_rails_07d0866117; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_application_documents
    ADD CONSTRAINT fk_rails_07d0866117 FOREIGN KEY (job_application_id) REFERENCES public.job_applications(id) ON DELETE CASCADE;


--
-- Name: consumer_otp_challenges fk_rails_104ed3bad5; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_otp_challenges
    ADD CONSTRAINT fk_rails_104ed3bad5 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id) ON DELETE CASCADE;


--
-- Name: member_lists fk_rails_10acc49a00; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_lists
    ADD CONSTRAINT fk_rails_10acc49a00 FOREIGN KEY (created_by_staff_user_id) REFERENCES public.staff_users(id);


--
-- Name: reward_qr_codes fk_rails_11d34c8315; Type: FK CONSTRAINT; Schema: public; Owner: -
--
-- Name: reward_items fk_rails_1922e176be; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT fk_rails_1922e176be FOREIGN KEY (drawing_called_off_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: reward_drawing_winners fk_rails_1b10ee2a67; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT fk_rails_1b10ee2a67 FOREIGN KEY (reward_item_id) REFERENCES public.reward_items(id) ON DELETE RESTRICT;


--
-- Name: email_campaigns fk_rails_1d697950c7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT fk_rails_1d697950c7 FOREIGN KEY (submitted_by_staff_user_id) REFERENCES public.staff_users(id);


--
-- Name: email_campaign_recipients fk_rails_1f89c0da67; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT fk_rails_1f89c0da67 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id);


--
-- Name: media_assets fk_rails_10ef3fdaac; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT fk_rails_10ef3fdaac FOREIGN KEY (uploaded_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--

ALTER TABLE ONLY public.reward_qr_codes
    ADD CONSTRAINT fk_rails_11d34c8315 FOREIGN KEY (claimed_by_consumer_id) REFERENCES public.consumer_accounts(id) ON DELETE SET NULL;


--
-- Name: external_event_snapshots fk_rails_20e9fa8ede; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_event_snapshots
    ADD CONSTRAINT fk_rails_20e9fa8ede FOREIGN KEY (curated_event_id) REFERENCES public.curated_events(id) ON DELETE SET NULL;


--
-- Name: legacy_reward_codes fk_rails_24ee9e41b5; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legacy_reward_codes
    ADD CONSTRAINT fk_rails_24ee9e41b5 FOREIGN KEY (legacy_reward_batch_id) REFERENCES public.legacy_reward_batches(id);


--
-- Name: external_event_snapshots fk_rails_252618ece1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_event_snapshots
    ADD CONSTRAINT fk_rails_252618ece1 FOREIGN KEY (decided_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: reward_import_members fk_rails_b9d9cce512; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_import_members
    ADD CONSTRAINT fk_rails_b9d9cce512 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id) ON DELETE CASCADE;


--
-- Name: reward_ledger_entries fk_rails_25cfd455d8; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_ledger_entries
    ADD CONSTRAINT fk_rails_25cfd455d8 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id) ON DELETE RESTRICT;


--
-- Name: promotion_brands fk_rails_276ee80771; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_brands
    ADD CONSTRAINT fk_rails_276ee80771 FOREIGN KEY (promotion_id) REFERENCES public.promotions(id) ON DELETE CASCADE;


--
-- Name: pending_uploads fk_rails_2b9e6eedc7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_uploads
    ADD CONSTRAINT fk_rails_2b9e6eedc7 FOREIGN KEY (job_posting_id) REFERENCES public.job_postings(id) ON DELETE CASCADE;


--
-- Name: curated_events fk_rails_3003af4b1c; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.curated_events
    ADD CONSTRAINT fk_rails_3003af4b1c FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE SET NULL;


--
-- Name: solid_queue_recurring_executions fk_rails_318a5533ed; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_recurring_executions
    ADD CONSTRAINT fk_rails_318a5533ed FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: reward_redemptions fk_rails_31a3a4fbcd; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_31a3a4fbcd FOREIGN KEY (reward_item_id) REFERENCES public.reward_items(id) ON DELETE RESTRICT;


--
-- Name: reward_qr_batches fk_rails_35ad48162e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_batches
    ADD CONSTRAINT fk_rails_35ad48162e FOREIGN KEY (voided_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: solid_queue_failed_executions fk_rails_39bbc7a631; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_failed_executions
    ADD CONSTRAINT fk_rails_39bbc7a631 FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: media_assets fk_rails_3d0457cfac; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT fk_rails_3d0457cfac FOREIGN KEY (supplier_approved_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: staff_role_assignments fk_rails_3ecf320538; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_assignments
    ADD CONSTRAINT fk_rails_3ecf320538 FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: staff_role_assignments fk_rails_405f7ef357; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_assignments
    ADD CONSTRAINT fk_rails_405f7ef357 FOREIGN KEY (pickup_store_id) REFERENCES public.pickup_stores(id) ON DELETE RESTRICT;


--
-- Name: staff_security_settings fk_rails_42b62636e9; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_security_settings
    ADD CONSTRAINT fk_rails_42b62636e9 FOREIGN KEY (updated_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: application_form_templates fk_rails_4498823ead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_form_templates
    ADD CONSTRAINT fk_rails_4498823ead FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE CASCADE;


--
-- Name: branches fk_rails_44a2eb5027; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT fk_rails_44a2eb5027 FOREIGN KEY (hero_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_redemptions fk_rails_4996047496; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_4996047496 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id) ON DELETE RESTRICT;


--
-- Name: reward_redemptions fk_rails_49f0588419; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_49f0588419 FOREIGN KEY (pickup_store_id) REFERENCES public.pickup_stores(id) ON DELETE RESTRICT;


--
-- Name: reward_ledger_entries fk_rails_4a3d378369; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_ledger_entries
    ADD CONSTRAINT fk_rails_4a3d378369 FOREIGN KEY (reward_redemption_id) REFERENCES public.reward_redemptions(id) ON DELETE RESTRICT;


--
-- Name: solid_queue_blocked_executions fk_rails_4cd34e2228; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_blocked_executions
    ADD CONSTRAINT fk_rails_4cd34e2228 FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: notification_deliveries fk_rails_50337240d7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT fk_rails_50337240d7 FOREIGN KEY (target_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: promotions fk_rails_569bb5fae5; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions
    ADD CONSTRAINT fk_rails_569bb5fae5 FOREIGN KEY (updated_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: reward_drawing_winners fk_rails_595b533a9d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT fk_rails_595b533a9d FOREIGN KEY (drawn_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: site_settings fk_rails_5e25956d16; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_5e25956d16 FOREIGN KEY (founder_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_items fk_rails_620408ff74; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT fk_rails_620408ff74 FOREIGN KEY (updated_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: inquiry_notes fk_rails_66d68c546f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiry_notes
    ADD CONSTRAINT fk_rails_66d68c546f FOREIGN KEY (author_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: site_settings fk_rails_6ab47449c7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_6ab47449c7 FOREIGN KEY (hero_now_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_redemptions fk_rails_6b39d65fcc; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_6b39d65fcc FOREIGN KEY (id_checked_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: pending_uploads fk_rails_6ee3cd0b2d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_uploads
    ADD CONSTRAINT fk_rails_6ee3cd0b2d FOREIGN KEY (consumed_by_job_application_id) REFERENCES public.job_applications(id) ON DELETE CASCADE;


--
-- Name: brands fk_rails_6f7eca8d95; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT fk_rails_6f7eca8d95 FOREIGN KEY (hero_media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: community_initiatives fk_rails_763e140f50; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.community_initiatives
    ADD CONSTRAINT fk_rails_763e140f50 FOREIGN KEY (media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_redemptions fk_rails_76e12e3360; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_76e12e3360 FOREIGN KEY (reward_drawing_winner_id) REFERENCES public.reward_drawing_winners(id) ON DELETE RESTRICT;


--
-- Name: reward_redemptions fk_rails_7984101c01; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_7984101c01 FOREIGN KEY (cancelled_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: solid_queue_batch_executions fk_rails_7c5e073422; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_batch_executions
    ADD CONSTRAINT fk_rails_7c5e073422 FOREIGN KEY (batch_id) REFERENCES public.solid_queue_batches(id) ON DELETE CASCADE;


--
-- Name: promotions fk_rails_7d0b5ecb07; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions
    ADD CONSTRAINT fk_rails_7d0b5ecb07 FOREIGN KEY (hero_media_id) REFERENCES public.media_assets(id) ON DELETE RESTRICT;


--
-- Name: consumer_sessions fk_rails_817c0873df; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_sessions
    ADD CONSTRAINT fk_rails_817c0873df FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id) ON DELETE CASCADE;


--
-- Name: solid_queue_ready_executions fk_rails_81fcbd66af; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_ready_executions
    ADD CONSTRAINT fk_rails_81fcbd66af FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: email_campaigns fk_rails_827f93cf8d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT fk_rails_827f93cf8d FOREIGN KEY (last_edited_by_staff_user_id) REFERENCES public.staff_users(id);


--
-- Name: job_application_documents fk_rails_840cb20f3a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_application_documents
    ADD CONSTRAINT fk_rails_840cb20f3a FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: inquiries fk_rails_870f195fa1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiries
    ADD CONSTRAINT fk_rails_870f195fa1 FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: inquiries fk_rails_8a987d9003; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiries
    ADD CONSTRAINT fk_rails_8a987d9003 FOREIGN KEY (assigned_to_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: brands fk_rails_8bbe364243; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT fk_rails_8bbe364243 FOREIGN KEY (brand_category_id) REFERENCES public.brand_categories(id) ON DELETE RESTRICT;


--
-- Name: email_campaigns fk_rails_8f0f228e8e; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT fk_rails_8f0f228e8e FOREIGN KEY (approved_by_staff_user_id) REFERENCES public.staff_users(id);


--
-- Name: staff_role_permissions fk_rails_8f8e5c46a7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_permissions
    ADD CONSTRAINT fk_rails_8f8e5c46a7 FOREIGN KEY (staff_role_id) REFERENCES public.staff_roles(id) ON DELETE CASCADE;


--
-- Name: staff_users fk_rails_9243c50d3a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_users
    ADD CONSTRAINT fk_rails_9243c50d3a FOREIGN KEY (invited_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: site_settings fk_rails_93569f296f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_93569f296f FOREIGN KEY (hero_then_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_redemptions fk_rails_959f86230a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_959f86230a FOREIGN KEY (no_show_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: history_milestones fk_rails_9635354aaa; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.history_milestones
    ADD CONSTRAINT fk_rails_9635354aaa FOREIGN KEY (media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_drawing_winners fk_rails_96fc5cb459; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT fk_rails_96fc5cb459 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id) ON DELETE RESTRICT;


--
-- Name: member_list_entries fk_rails_9a5460762d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_list_entries
    ADD CONSTRAINT fk_rails_9a5460762d FOREIGN KEY (member_list_id) REFERENCES public.member_lists(id) ON DELETE CASCADE;


--
-- Name: solid_queue_claimed_executions fk_rails_9cfe4d4944; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_claimed_executions
    ADD CONSTRAINT fk_rails_9cfe4d4944 FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: consumer_refresh_tokens fk_rails_9d40c752cc; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_refresh_tokens
    ADD CONSTRAINT fk_rails_9d40c752cc FOREIGN KEY (consumer_session_id) REFERENCES public.consumer_sessions(id) ON DELETE CASCADE;


--
-- Name: reward_ledger_entries fk_rails_a33535550c; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_ledger_entries
    ADD CONSTRAINT fk_rails_a33535550c FOREIGN KEY (reward_qr_code_id) REFERENCES public.reward_qr_codes(id) ON DELETE RESTRICT;


--
-- Name: history_milestones fk_rails_a3eea501de; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.history_milestones
    ADD CONSTRAINT fk_rails_a3eea501de FOREIGN KEY (photo_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: promotions fk_rails_a61e4d5b8c; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions
    ADD CONSTRAINT fk_rails_a61e4d5b8c FOREIGN KEY (created_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: reward_qr_batches fk_rails_a6705e2cf1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_batches
    ADD CONSTRAINT fk_rails_a6705e2cf1 FOREIGN KEY (created_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: email_campaign_recipients fk_rails_a782f2c137; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT fk_rails_a782f2c137 FOREIGN KEY (email_campaign_id) REFERENCES public.email_campaigns(id);


--
-- Name: job_postings fk_rails_a7a88ceca3; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_postings
    ADD CONSTRAINT fk_rails_a7a88ceca3 FOREIGN KEY (application_form_template_id) REFERENCES public.application_form_templates(id) ON DELETE SET NULL;


--
-- Name: job_applications fk_rails_a83b7c1642; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_applications
    ADD CONSTRAINT fk_rails_a83b7c1642 FOREIGN KEY (reviewed_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: job_applications fk_rails_b5a22355e4; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_applications
    ADD CONSTRAINT fk_rails_b5a22355e4 FOREIGN KEY (entered_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: inquiry_notes fk_rails_afe4a24a84; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiry_notes
    ADD CONSTRAINT fk_rails_afe4a24a84 FOREIGN KEY (inquiry_id) REFERENCES public.inquiries(id) ON DELETE CASCADE;


--
-- Name: email_campaigns fk_rails_b3193d67e5; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT fk_rails_b3193d67e5 FOREIGN KEY (started_by_staff_user_id) REFERENCES public.staff_users(id);


--
-- Name: reward_drawing_winners fk_rails_b4b58e2483; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT fk_rails_b4b58e2483 FOREIGN KEY (replaces_winner_id) REFERENCES public.reward_drawing_winners(id) ON DELETE RESTRICT;


--
-- Name: leadership_profiles fk_rails_b7f540065c; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leadership_profiles
    ADD CONSTRAINT fk_rails_b7f540065c FOREIGN KEY (photo_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_drawing_winners fk_rails_b9728299da; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT fk_rails_b9728299da FOREIGN KEY (reward_redemption_id) REFERENCES public.reward_redemptions(id) ON DELETE RESTRICT;


--
-- Name: solid_queue_batch_executions fk_rails_bc9f981155; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_batch_executions
    ADD CONSTRAINT fk_rails_bc9f981155 FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: job_postings fk_rails_bd8b246262; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_postings
    ADD CONSTRAINT fk_rails_bd8b246262 FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: announcements fk_rails_c184487f3f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT fk_rails_c184487f3f FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE CASCADE;


--
-- Name: staff_role_assignments fk_rails_c19c933113; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_assignments
    ADD CONSTRAINT fk_rails_c19c933113 FOREIGN KEY (staff_role_id) REFERENCES public.staff_roles(id) ON DELETE RESTRICT;


--
-- Name: reward_items fk_rails_c237b292b8; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT fk_rails_c237b292b8 FOREIGN KEY (media_id) REFERENCES public.media_assets(id) ON DELETE RESTRICT;


--
-- Name: solid_queue_scheduled_executions fk_rails_c4316f352d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.solid_queue_scheduled_executions
    ADD CONSTRAINT fk_rails_c4316f352d FOREIGN KEY (job_id) REFERENCES public.solid_queue_jobs(id) ON DELETE CASCADE;


--
-- Name: reward_qr_codes fk_rails_c6e5b81c0d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_qr_codes
    ADD CONSTRAINT fk_rails_c6e5b81c0d FOREIGN KEY (reward_qr_batch_id) REFERENCES public.reward_qr_batches(id) ON DELETE RESTRICT;


--
-- Name: branches fk_rails_c91a95936d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT fk_rails_c91a95936d FOREIGN KEY (crest_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_ledger_entries fk_rails_ccdce1a814; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_ledger_entries
    ADD CONSTRAINT fk_rails_ccdce1a814 FOREIGN KEY (adjusted_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE RESTRICT;


--
-- Name: site_settings fk_rails_d532767f17; Type: FK CONSTRAINT; Schema: public; Owner: -
--
-- Name: member_list_entries fk_rails_d5469d1974; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member_list_entries
    ADD CONSTRAINT fk_rails_d5469d1974 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id);


--
-- Name: media_uploads fk_rails_cea7848416; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_uploads
    ADD CONSTRAINT fk_rails_cea7848416 FOREIGN KEY (media_asset_id) REFERENCES public.media_assets(id) ON DELETE CASCADE;


--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_d532767f17 FOREIGN KEY (team_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: email_campaigns fk_rails_d4c3654d4f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT fk_rails_d4c3654d4f FOREIGN KEY (created_by_staff_user_id) REFERENCES public.staff_users(id);


--
-- Name: service_markets fk_rails_d57d9f4bd2; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_markets
    ADD CONSTRAINT fk_rails_d57d9f4bd2 FOREIGN KEY (serving_branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: site_settings fk_rails_d6f3ed241a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_d6f3ed241a FOREIGN KEY (brands_door_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_items fk_rails_d7d9b9f6ae; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT fk_rails_d7d9b9f6ae FOREIGN KEY (created_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: consumer_accounts fk_rails_d9b598192f; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consumer_accounts
    ADD CONSTRAINT fk_rails_d9b598192f FOREIGN KEY (suspended_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: brands fk_rails_df2ce9f173; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT fk_rails_df2ce9f173 FOREIGN KEY (logo_media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_items fk_rails_dfb4b5e2c2; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT fk_rails_dfb4b5e2c2 FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE RESTRICT;


--
-- Name: curated_events fk_rails_e1a22fd9d3; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.curated_events
    ADD CONSTRAINT fk_rails_e1a22fd9d3 FOREIGN KEY (media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_drawing_winners fk_rails_e355ef1a58; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_drawing_winners
    ADD CONSTRAINT fk_rails_e355ef1a58 FOREIGN KEY (redrawn_by_staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: reward_qr_batches fk_rails_e8cf9bd8e2; Type: FK CONSTRAINT; Schema: public; Owner: -
--
-- Name: media_uploads fk_rails_e831dde586; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_uploads
    ADD CONSTRAINT fk_rails_e831dde586 FOREIGN KEY (staff_user_id) REFERENCES public.staff_users(id) ON DELETE CASCADE;


--

ALTER TABLE ONLY public.reward_qr_batches
    ADD CONSTRAINT fk_rails_e8cf9bd8e2 FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE RESTRICT;


--
-- Name: notify_interests fk_rails_eb03b11308; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notify_interests
    ADD CONSTRAINT fk_rails_eb03b11308 FOREIGN KEY (consumer_account_id) REFERENCES public.consumer_accounts(id);


--
-- Name: site_settings fk_rails_ec86547cd7; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT fk_rails_ec86547cd7 FOREIGN KEY (founder_family_media_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: reward_redemptions fk_rails_eeb014fb5a; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_rails_eeb014fb5a FOREIGN KEY (refunded_ledger_entry_id) REFERENCES public.reward_ledger_entries(id) ON DELETE RESTRICT;


--
-- Name: hero_mosaic_tiles fk_rails_f15b722686; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hero_mosaic_tiles
    ADD CONSTRAINT fk_rails_f15b722686 FOREIGN KEY (media_asset_id) REFERENCES public.media_assets(id) ON DELETE CASCADE;


--
-- Name: staff_role_assignments fk_rails_f2ebdcc08b; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_assignments
    ADD CONSTRAINT fk_rails_f2ebdcc08b FOREIGN KEY (staff_user_id) REFERENCES public.staff_users(id) ON DELETE CASCADE;


--
-- Name: job_applications fk_rails_f327a576fa; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_applications
    ADD CONSTRAINT fk_rails_f327a576fa FOREIGN KEY (job_posting_id) REFERENCES public.job_postings(id) ON DELETE RESTRICT;


--
-- Name: promotion_brands fk_rails_f5cd2eb344; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_brands
    ADD CONSTRAINT fk_rails_f5cd2eb344 FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE RESTRICT;


--
-- Name: job_applications fk_rails_f6b29a5025; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_applications
    ADD CONSTRAINT fk_rails_f6b29a5025 FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;


--
-- Name: contact_desks fk_rails_ff432dc196; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_desks
    ADD CONSTRAINT fk_rails_ff432dc196 FOREIGN KEY (branch_id) REFERENCES public.branches(id);


--
-- Name: reward_item_categories fk_reward_item_categories_category; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_item_categories
    ADD CONSTRAINT fk_reward_item_categories_category FOREIGN KEY (reward_category_id) REFERENCES public.reward_categories(id) ON DELETE RESTRICT;


--
-- Name: reward_item_categories fk_reward_item_categories_item; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_item_categories
    ADD CONSTRAINT fk_reward_item_categories_item FOREIGN KEY (reward_item_id) REFERENCES public.reward_items(id) ON DELETE CASCADE;


--
-- Name: reward_items fk_reward_items_category; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_items
    ADD CONSTRAINT fk_reward_items_category FOREIGN KEY (category_id) REFERENCES public.reward_categories(id) ON DELETE RESTRICT;


--
-- Name: reward_redemptions fk_reward_redemptions_dispatched_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reward_redemptions
    ADD CONSTRAINT fk_reward_redemptions_dispatched_by FOREIGN KEY (dispatched_by_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

SET search_path TO "$user", public;

INSERT INTO "schema_migrations" (version) VALUES
('20261229010000'),
('20261226090100'),
('20261226090000'),
('20261221170000'),
('20261221160100'),
('20261221160000'),
('20261221150001'),
('20261221150000'),
('20261221133000'),
('20261221131000'),
('20261221130001'),
('20261221130000'),
('20261221120600'),
('20261221120500'),
('20261221090000'),
('20261212390200'),
('20261212390100'),
('20261212390000'),
('20261212370000'),
('20261212360000'),
('20261212350000'),
('20261211320100'),
('20261211320000'),
('20261211310000'),
('20261211300100'),
('20261211300000'),
('20261211290100'),
('20261211290000'),
('20261211280300'),
('20261211280200'),
('20261211280100'),
('20261211280000'),
('20261211270100'),
('20261211270000'),
('20261211260000'),
('20261211250200'),
('20261211250100'),
('20261211250000'),
('20261211240000'),
('20261211220000'),
('20261211210100'),
('20261211210000'),
('20261211200200'),
('20261211200100'),
('20261211200000'),
('20261211170300'),
('20261211170200'),
('20261211170100'),
('20261211170000'),
('20261211160200'),
('20261211160100'),
('20261211160000'),
('20261211150200'),
('20261211150100'),
('20261211150050'),
('20261211150000'),
('20261211120000'),
('20261211110000'),
('20261211101500'),
('20261211061000'),
('20261211060000'),
('20261211050000'),
('20261211042000'),
('20261211041000'),
('20261211040000'),
('20261211030000'),
('20261211020000'),
('20261211010000'),
('20261211000000'),
('20261210110001'),
('20261210110000'),
('20261210100000'),
('20261210090000'),
('20261210080001'),
('20261210080000'),
('20261210000004'),
('20261210000003'),
('20261210000002'),
('20261210000001'),
('20261209000009'),
('20261209000008'),
('20261209000007'),
('20261209000006'),
('20261209000005'),
('20261209000004'),
('20261209000003'),
('20261209000002'),
('20261209000001'),
('20261208000004'),
('20261208000003'),
('20261208000002'),
('20261208000001');

