-- ============================================================
-- 09_phone_email_validation.sql
-- Safe phone & email normalisation, data_quality_issues tracking,
-- and CHECK constraints for Oracle mode.
-- ============================================================

CREATE TABLE data_quality_issues (
  issue_id       NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name     VARCHAR2(50) NOT NULL,
  record_id      NUMBER NOT NULL,
  column_name    VARCHAR2(50) NOT NULL,
  invalid_value  VARCHAR2(300),
  reason         VARCHAR2(200) NOT NULL,
  detected_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

DECLARE
  v_fixed_phones   NUMBER := 0;
  v_cleared_phones NUMBER := 0;
  v_fixed_emails   NUMBER := 0;
  v_cleared_emails NUMBER := 0;

  FUNCTION norm_phone(p_raw IN VARCHAR2) RETURN VARCHAR2 IS
    v_clean VARCHAR2(100);
  BEGIN
    IF p_raw IS NULL OR TRIM(p_raw) IS NULL THEN
      RETURN NULL;
    END IF;
    IF REGEXP_LIKE(TRIM(p_raw), '[^0-9+\s\-()]') THEN
      RETURN NULL;
    END IF;
    v_clean := REGEXP_REPLACE(TRIM(p_raw), '[\s\-()]', '');
    IF REGEXP_LIKE(v_clean, '^(\+91|91|0)?[6-9][0-9]{9}$') THEN
      RETURN '+91' || REGEXP_REPLACE(v_clean, '^(\+91|91|0)?([6-9][0-9]{9})$', '\2');
    END IF;
    RETURN NULL;
  END;

  FUNCTION norm_email(p_raw IN VARCHAR2) RETURN VARCHAR2 IS
    v_clean VARCHAR2(300);
  BEGIN
    IF p_raw IS NULL OR TRIM(p_raw) IS NULL THEN
      RETURN NULL;
    END IF;
    v_clean := LOWER(TRIM(p_raw));
    IF LENGTH(v_clean) > 254 THEN
      RETURN NULL;
    END IF;
    IF REGEXP_LIKE(v_clean, '^[a-z0-9._%+\-]+@[a-z0-9\-]+(\.[a-z0-9\-]+)+$') THEN
      RETURN v_clean;
    END IF;
    RETURN NULL;
  END;
BEGIN
  -- Customer scan
  FOR r IN (SELECT customer_id, phone, email FROM customer WHERE phone IS NOT NULL OR email IS NOT NULL) LOOP
    IF r.phone IS NOT NULL THEN
      IF norm_phone(r.phone) IS NOT NULL THEN
        IF r.phone <> norm_phone(r.phone) THEN
          UPDATE customer SET phone = norm_phone(r.phone) WHERE customer_id = r.customer_id;
          v_fixed_phones := v_fixed_phones + 1;
        END IF;
      ELSE
        INSERT INTO data_quality_issues (table_name, record_id, column_name, invalid_value, reason)
        VALUES ('customer', r.customer_id, 'phone', r.phone, 'Invalid Indian mobile number');
        UPDATE customer SET phone = NULL WHERE customer_id = r.customer_id;
        v_cleared_phones := v_cleared_phones + 1;
      END IF;
    END IF;
    IF r.email IS NOT NULL THEN
      IF norm_email(r.email) IS NOT NULL THEN
        IF r.email <> norm_email(r.email) THEN
          UPDATE customer SET email = norm_email(r.email) WHERE customer_id = r.customer_id;
          v_fixed_emails := v_fixed_emails + 1;
        END IF;
      ELSE
        INSERT INTO data_quality_issues (table_name, record_id, column_name, invalid_value, reason)
        VALUES ('customer', r.customer_id, 'email', r.email, 'Invalid email format');
        UPDATE customer SET email = NULL WHERE customer_id = r.customer_id;
        v_cleared_emails := v_cleared_emails + 1;
      END IF;
    END IF;
  END LOOP;

  -- Supplier scan
  FOR r IN (SELECT supplier_id, phone, email FROM supplier WHERE phone IS NOT NULL OR email IS NOT NULL) LOOP
    IF r.phone IS NOT NULL THEN
      IF norm_phone(r.phone) IS NOT NULL THEN
        IF r.phone <> norm_phone(r.phone) THEN
          UPDATE supplier SET phone = norm_phone(r.phone) WHERE supplier_id = r.supplier_id;
          v_fixed_phones := v_fixed_phones + 1;
        END IF;
      ELSE
        INSERT INTO data_quality_issues (table_name, record_id, column_name, invalid_value, reason)
        VALUES ('supplier', r.supplier_id, 'phone', r.phone, 'Invalid Indian mobile number');
        UPDATE supplier SET phone = NULL WHERE supplier_id = r.supplier_id;
        v_cleared_phones := v_cleared_phones + 1;
      END IF;
    END IF;
    IF r.email IS NOT NULL THEN
      IF norm_email(r.email) IS NOT NULL THEN
        IF r.email <> norm_email(r.email) THEN
          UPDATE supplier SET email = norm_email(r.email) WHERE supplier_id = r.supplier_id;
          v_fixed_emails := v_fixed_emails + 1;
        END IF;
      ELSE
        INSERT INTO data_quality_issues (table_name, record_id, column_name, invalid_value, reason)
        VALUES ('supplier', r.supplier_id, 'email', r.email, 'Invalid email format');
        UPDATE supplier SET email = NULL WHERE supplier_id = r.supplier_id;
        v_cleared_emails := v_cleared_emails + 1;
      END IF;
    END IF;
  END LOOP;

  DBMS_OUTPUT.PUT_LINE('Phone/Email migration: fixed_phones=' || v_fixed_phones || ', cleared_phones=' || v_cleared_phones || ', fixed_emails=' || v_fixed_emails || ', cleared_emails=' || v_cleared_emails);
END;
/

ALTER TABLE customer ADD CONSTRAINT chk_customer_phone_in
  CHECK (phone IS NULL OR REGEXP_LIKE(phone, '^\+91[6-9][0-9]{9}$'));

ALTER TABLE supplier ADD CONSTRAINT chk_supplier_phone_in
  CHECK (phone IS NULL OR REGEXP_LIKE(phone, '^\+91[6-9][0-9]{9}$'));
