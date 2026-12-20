-- Settings for the whole site, set by its super admins on /site-analytics (src/site/siteanalytics.js). For now one:
--   analytics_tz  the time zone the site analytics count days in ("America/Los_Angeles"); none means UTC
CREATE TABLE site_settings (
  key     TEXT PRIMARY KEY,
  value   TEXT NOT NULL,
  set_by  TEXT NOT NULL,
  set_at  INTEGER NOT NULL
);
