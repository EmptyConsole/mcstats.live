# The mod's jars go here (npm run build:mod); they're served at /downloads/<jar>.
# One jar per Minecraft version (Fabric: mcstats-fabric-<version>+mc<minecraft>.jar, mcstats-chat-… up to 2.17.0;
# Paper: mcstats-paper-…; Forge: mcstats-forge-…). The dashboard lists every jar here
# (scripts/mod-info.mjs reads each one's fabric.mod.json), so admins can pick a Minecraft version and a mod version.
# They're kept in git: pushing deploys the site from the repository, so a jar that's only on one machine isn't on the site.
# Keep older versions' jars to keep offering them; delete one to stop offering it.
