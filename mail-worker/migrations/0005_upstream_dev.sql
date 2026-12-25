ALTER TABLE setting ADD COLUMN linuxdo_client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN linuxdo_client_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN github_client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN github_client_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN google_client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN google_client_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN linuxdo_switch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE setting ADD COLUMN github_switch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE setting ADD COLUMN google_switch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE setting ADD COLUMN auto_clean_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE setting ADD COLUMN auto_clean_exclude TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN webhook_url TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN webhook_status INTEGER NOT NULL DEFAULT 1;
ALTER TABLE setting ADD COLUMN webhook_retry INTEGER NOT NULL DEFAULT 0;
ALTER TABLE setting ADD COLUMN webhook_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE setting ADD COLUMN login_verify_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE setting ADD COLUMN trash_clean_days INTEGER NOT NULL DEFAULT 0;
UPDATE setting SET auto_refresh = CASE WHEN auto_refresh = 0 THEN 1 ELSE 2 END
WHERE auto_refresh NOT IN (1, 2);
ALTER TABLE role ADD COLUMN folder_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email ADD COLUMN sender_email TEXT NOT NULL DEFAULT '';
ALTER TABLE email ADD COLUMN trash_time TEXT;
ALTER TABLE email ADD COLUMN folder_id INTEGER NOT NULL DEFAULT 0;
UPDATE email SET is_del = 2 WHERE is_del = 1
AND EXISTS (SELECT 1 FROM account WHERE account.account_id = email.account_id AND account.is_del = 0)
AND EXISTS (SELECT 1 FROM user WHERE user.user_id = email.user_id AND user.is_del = 0);
UPDATE email SET unread = 1, sender_email = COALESCE(send_email, ''),
    to_email = COALESCE(NULLIF(to_email, ''), (
        SELECT group_concat(NULLIF(trim(CASE recipient_item.type
            WHEN 'object' THEN json_extract(recipient_item.value, '$.address')
            WHEN 'text' THEN recipient_item.value END), ''), ', ')
        FROM json_each(CASE WHEN json_valid(email.recipient) THEN email.recipient ELSE '[]' END) AS recipient_item
        WHERE typeof(recipient_item.key) = 'integer'
    ), '') WHERE type = 1;
CREATE TABLE IF NOT EXISTS folder (
    folder_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    create_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_folder_user_sort ON folder(user_id, sort, folder_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folder_user_name ON folder(user_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_email_folder ON email(user_id, folder_id, is_del, email_id, account_id) WHERE folder_id > 0;
CREATE INDEX IF NOT EXISTS idx_email_trash_created ON email(user_id, is_del, create_time, email_id, account_id) WHERE is_del = 2;
CREATE INDEX IF NOT EXISTS idx_email_trash_expiry ON email(is_del, trash_time) WHERE trash_time IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_email_create_time ON email(create_time);
CREATE INDEX IF NOT EXISTS idx_email_user_create_time ON email(user_id, create_time);
CREATE INDEX IF NOT EXISTS idx_email_list_user ON email(user_id, type, is_del, email_id);
CREATE INDEX IF NOT EXISTS idx_email_list_account ON email(user_id, account_id, type, is_del, email_id);
CREATE INDEX IF NOT EXISTS idx_star_user_email ON star(user_id, email_id);
CREATE INDEX IF NOT EXISTS idx_star_email_user ON star(email_id, user_id);
CREATE INDEX IF NOT EXISTS idx_email_name_nocase ON email(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_email_subject_nocase ON email(subject COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_email_to_email_nocase ON email(to_email COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_email_send_email_nocase ON email(send_email COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_email_noone_id ON email(email_id) WHERE status = 7;
CREATE INDEX IF NOT EXISTS idx_email_type_id ON email(type, email_id);
CREATE INDEX IF NOT EXISTS idx_account_user_del_sort ON account(user_id, is_del, sort, account_id);
CREATE INDEX IF NOT EXISTS idx_email_saving_account ON email(account_id) WHERE status = 6;
CREATE INDEX IF NOT EXISTS idx_email_type_name ON email(type, name);
CREATE INDEX IF NOT EXISTS idx_email_type_create_time ON email(type, create_time);
CREATE INDEX IF NOT EXISTS idx_user_create_time ON user(create_time);
CREATE INDEX IF NOT EXISTS idx_user_type ON user(type);
CREATE INDEX IF NOT EXISTS idx_attachments_email_type ON attachments(email_id, type);
CREATE INDEX IF NOT EXISTS idx_role_perm_role ON role_perm(role_id);
CREATE INDEX IF NOT EXISTS idx_oauth_oauth_user_id ON oauth(oauth_user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_user_id ON oauth(user_id);
INSERT OR IGNORE INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
    (37, '文件夹', NULL, 0, 0, 1.1),
    (38, '文件夹添加', 'folder:add', 37, 2, 0);
