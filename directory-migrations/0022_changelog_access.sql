-- Changelog (/internal/changelog) is a page of its own to give an account on /internal/roles. Until now everyone who could see any
-- internal page saw it, so whoever is on the list keeps it, until a super admin unticks it.
UPDATE internal_access SET pages = pages || ',changelog' WHERE pages <> '' AND ',' || pages || ',' NOT LIKE '%,changelog,%';
