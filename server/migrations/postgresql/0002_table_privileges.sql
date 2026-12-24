-- 0002_table_privileges.sql: table privileges for the four roles of D9 (P3-04).
--
-- Applied by the Migration_Runner as the database's Owner_Role. The same file
-- (same SHA-256) runs on datamind_business and datamind_business_test: it picks
-- one of two literal role maps by current_database(), refuses any other
-- database, and refuses unless current_user is the owner of the matched set.
-- No role name comes from a setting, argument or environment variable; names
-- reach SQL only through format('%I'). Revoke-then-grant makes a re-run leave
-- identical privileges. Role-level settings and CONNECT grants are provisioning
-- (scripts/dev-db/provision.py), not this file. Design 3.1.5. LF line endings.

DO $privileges$
DECLARE
    v_owner text; v_loader text; v_scoring text; v_analytics text;
    o_owner text; o_loader text; o_scoring text; o_analytics text;
BEGIN
    IF current_database() = 'datamind_business' THEN
        v_owner := 'datamind_owner'; v_loader := 'datamind_loader';
        v_scoring := 'datamind_scoring'; v_analytics := 'datamind_analytics_ro';
        o_owner := 'datamind_test_owner'; o_loader := 'datamind_test_loader';
        o_scoring := 'datamind_test_scoring'; o_analytics := 'datamind_test_analytics_ro';
    ELSIF current_database() = 'datamind_business_test' THEN
        v_owner := 'datamind_test_owner'; v_loader := 'datamind_test_loader';
        v_scoring := 'datamind_test_scoring'; v_analytics := 'datamind_test_analytics_ro';
        o_owner := 'datamind_owner'; o_loader := 'datamind_loader';
        o_scoring := 'datamind_scoring'; o_analytics := 'datamind_analytics_ro';
    ELSE
        RAISE EXCEPTION 'privilege migration refused for this database';
    END IF;
    IF current_user <> v_owner THEN
        RAISE EXCEPTION 'privilege migration must run as the owner of this database';
    END IF;

    EXECUTE 'REVOKE ALL ON SCHEMA public FROM PUBLIC';
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I, %I, %I, %I, %I, %I, %I',
        v_loader, v_scoring, v_analytics, o_owner, o_loader, o_scoring, o_analytics);
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I, %I, %I', v_loader, v_scoring, v_analytics);

    EXECUTE format('REVOKE ALL ON TABLE customers, subscriptions, transactions, customer_metrics,
        churn_predictions, dataset_metadata, migration_history
        FROM PUBLIC, %I, %I, %I, %I, %I, %I, %I',
        v_loader, v_scoring, v_analytics, o_owner, o_loader, o_scoring, o_analytics);
    EXECUTE format('REVOKE ALL ON SEQUENCE customer_metrics_id_seq
        FROM PUBLIC, %I, %I, %I, %I, %I, %I, %I',
        v_loader, v_scoring, v_analytics, o_owner, o_loader, o_scoring, o_analytics);

    EXECUTE format('GRANT SELECT ON customers, subscriptions, transactions, customer_metrics,
        churn_predictions, dataset_metadata TO %I, %I', v_analytics, v_scoring);
    EXECUTE format('GRANT INSERT, UPDATE, DELETE ON churn_predictions TO %I', v_scoring);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON customers, subscriptions, transactions,
        customer_metrics, dataset_metadata TO %I', v_loader);
    EXECUTE format('GRANT USAGE ON SEQUENCE customer_metrics_id_seq TO %I', v_loader);
END
$privileges$;
