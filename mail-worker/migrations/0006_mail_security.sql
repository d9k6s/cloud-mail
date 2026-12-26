ALTER TABLE email ADD COLUMN security_report TEXT;
ALTER TABLE email ADD COLUMN security_label TEXT;
CREATE INDEX idx_email_quarantine ON email(user_id, folder_id, email_id) WHERE folder_id < 0 AND is_del = 0;
CREATE INDEX idx_email_feedback ON email(user_id, email_id DESC) WHERE security_label IS NOT NULL AND is_del = 0;
CREATE TABLE mail_security_policy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    config TEXT NOT NULL
);
CREATE TABLE mail_security_budget (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    day TEXT NOT NULL,
    calls INTEGER NOT NULL
);
