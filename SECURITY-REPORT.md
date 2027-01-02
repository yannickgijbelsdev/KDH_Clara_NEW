# Securityrapport – pentest 19-12-2026 03:38 (Europe/Brussels)
**Type run:** volledig (nachtelijke run)
**Repository:** `yannickgijbelsdev/KDH_Clara_NEW` (publiek) – gescand op commit `528268d920cad4cc496c409b410fceffd248e3c3`
**Branch met fixes:** `security/pentest-2026-12-19-0338`
**Bijgewerkt:** 21-12-2026 03:38 (volledige run) – `main` ongewijzigd sinds 19-12; één nieuwe bevinding (#17), opgelost. Deze run gebruikte geen gitleaks of semgrep: de download werd door de beveiliging van de sessie geblokkeerd. In de plaats kwam een eigen patroonzoektocht over de volledige git-historie. Die leverde geen nieuwe geheimen op ten opzichte van de vorige run.

**Bijgewerkt:** 21-12-2026 15:38 (incrementele run) – nieuwe commit `9881e157711b7741f547a415ae227a892c7f08c8` op `main` (artikel vastpinnen) nagekeken en in deze branch gemerged. Eén nieuwe bevinding (#18), opgelost.

**Bijgewerkt:** 22-12-2026 03:38 (volledige run) – `main` ongewijzigd sinds de vorige run (commit `9881e157711b7741f547a415ae227a892c7f08c8`). Opnieuw gescand met gitleaks (werkboom en volledige git-historie), semgrep (lokale regelset), pip-audit en yarn audit (27 meldingen, allemaal via `react-scripts`, minder dan vorige run). Geen nieuwe geheimen en geen nieuwe codeproblemen. Eén nieuw dependency-advies (#19, Info, geen actie nodig). Geen nieuwe code-fixes.

**Bijgewerkt:** 23-12-2026 03:38 (volledige run) – `main` (nu commit `b808a55`) is in deze branch gemerged (gewone merge). Nieuw op `main`: één commit die de Koodh Support-balk compacter maakt op schermen smaller dan 1280px (`KoodhQueueBar.js`, `SupportQueueBar.js`). Nagekeken: enkel CSS-klassen en een `title`-attribuut, geen nieuwe data, routes of HTML-invoer. Opnieuw gescand met gitleaks, pip-audit en `yarn audit`. Nieuw: bevinding 20 (Info, build-tooling). Geen nieuwe code-fixes. De samenvattingstabel hieronder telt de bevindingen van vóór deze update.

**Bijgewerkt:** 24-12-2026 12:38 (incrementele run) – nieuwe commit `10d6d8329b7d4c73a276ceea97a9e16c5635d519` op `main` (live video van Clara Frames Studio naar de Video Endpoints: verbindingssleutels, upload van videostukjes en een eigen publieke speler) nagekeken en in deze branch gemerged (gewone merge, conflictvrij). Eén nieuwe bevinding (#21, Laag, aanbeveling). Geen nieuwe code-fixes. Geen geheimen in de nieuwe commit en geen gewijzigde dependencies.

**Bijgewerkt:** 24-12-2026 18:38 (incrementele run) – twee nieuwe commits op `main` (`9c0b8b5` lopende uitzending op de kaart van een video endpoint, `43e3daf929fe5326271166ae1f2d6ce9924a6fe0` live speler start altijd zonder geluid, casten naar Chromecast en AirPlay) nagekeken en in deze branch gemerged (gewone merge, conflictvrij). Twee nieuwe bevindingen (#22 Laag, aanbeveling; #23 Info). Geen nieuwe code-fixes. Geen geheimen in de nieuwe commits en geen gewijzigde dependencies.

**Bijgewerkt:** 28-12-2026 18:38 (incrementele run) – twee nieuwe commits op `main` nagekeken en in deze branch gemerged (gewone merge, `main` = `ebac50a5cae0914d5b4e128904a77909f97e98f2`): `067bafb` (netwerkbeheerders en Koodh Support melden zich enkel nog aan via Noxdock) en `ebac50a` (site-middleware: zonder site-header krijg je je enige site of een 400, en een ID van iets van een andere site geeft 404). Nagekeken met gitleaks en een handmatige review; semgrep kon niet draaien (register `semgrep.dev` geblokkeerd door de netwerkinstellingen van de sessie). Geen nieuwe Kritiek/Hoog/Middel. Nieuw: bevinding 24 (Laag) en 25 (Info). Commit `ebac50a` verkleint het risico van bevinding 2 duidelijk (zie de noot bij 24). Geen nieuwe code-fixes.

**Bijgewerkt:** 29-12-2026 03:38 (volledige run) – `main` (nu commit `94c05c6`) is in deze branch gemerged (gewone merge, geen conflicten). Nieuw op `main`: één commit van 29-12-2026 (programmapagina: gewone dagcellen met de shows op brede schermen, en "terug" vanaf een show keert terug naar het schema; `CalendarPage.js`, `ShowDetailPage.js`). Nagekeken: `month` en `day` uit de URL-query worden alleen als datum geparsed; de terugkeerlink komt uit `location.state`, die alleen de app zelf zet (niet via een externe link), en gaat via `navigate()` naar een intern pad, dus geen open redirect. Geen nieuwe HTML-invoer of API-aanroepen. Opnieuw gescand met gitleaks (werkboom en volledige historie van alle branches: geen nieuwe geheimen, alleen de bekende treffers) en pip-audit (geen nieuwe adviezen ten opzichte van de vorige run). `yarn audit` vond twee nieuwe adviezen in de build-keten: **bevinding 26 (Info, opgelost) en 27 (Info, aanbeveling)**. `yarn audit` (dependencies) ging van 0 kritiek / 12 hoog / 30 middel / 5 laag naar 0 / 10 / 28 / 2. `yarn install` en `yarn build`: OK (Compiled with warnings: bestaande eslint-waarschuwingen over hook-dependencies, ook op `main`; met `CI=true` worden die als fout behandeld). De samenvattingstabel hieronder telt de bevindingen van vóór deze update.

**Bijgewerkt:** 30-12-2026 03:38 (volledige run) – `main` ongewijzigd sinds de vorige run (commit `94c05c6`), en geen nieuwe commits op welke branch ook. Gitleaks is daarom niet opnieuw gedraaid: de volledige historie is in de vorige run gescand en sindsdien niet veranderd. Opnieuw gescand met pip-audit (zelfde adviezen als de vorige run) en de frontend-audit: `yarn audit --groups dependencies` ging van 0 kritiek / 10 hoog / 28 middel / 2 laag naar 0 / 11 / 32 / 2; het verschil zijn precies de vijf nieuwe adviezen van vandaag voor `html-minifier-terser`. Nieuw: **bevinding 28 (Info, aanbeveling)**. Geen nieuwe code-fixes, dus geen nieuwe build nodig. De samenvattingstabel hieronder telt de bevindingen van vóór deze update.

**Bijgewerkt:** 31-12-2026 03:38 (volledige run) – `main` ongewijzigd sinds de vorige run (commit `94c05c6`), en geen nieuwe commits op welke branch ook. Gitleaks is daarom niet opnieuw gedraaid: de volledige historie is eerder gescand en sindsdien niet veranderd. Semgrep kon zijn regelset niet downloaden (netwerk afgeschermd); de code is sinds de vorige review niet gewijzigd. pip-audit: alleen het bekende Pillow-advies, bevinding 19. `yarn audit --groups dependencies` ging van 0 kritiek / 28 hoog / 34 middel / 2 laag naar 0 / 12 / 34 / 2 na de fix. Nieuw: **bevinding 29 (Info, opgelost: `ws` in de lockfile bijgewerkt)** en **bevinding 30 (Info, aanbeveling: drie extra html-minifier-terser-adviezen)**. Na de fix: `yarn install --frozen-lockfile` geslaagd, `yarn test` geslaagd (geen falende tests); `yarn build` geslaagd ("Compiled with warnings": bestaande lint-waarschuwingen, niet door deze wijziging). De samenvattingstabel hieronder telt de bevindingen van vóór deze update.

## Samenvatting
| Ernst | Aantal | Opgelost in deze branch |
|---|---|---|
| Kritiek | 2 | 1 |
| Hoog | 2 | 2 |
| Middel | 7 | 5 |
| Laag | 5 | 2 (deels) |
| Info | 3 | – |

De basis is sterk: Argon2id-wachtwoorden, access tokens die aan een server-sessie gebonden zijn, verplichte 2FA, replay-bescherming op TOTP, rate limits en lockout op login, een SSRF-helper, `safe_path` tegen path traversal, een eigen securitytestsuite en `pip-audit` zonder meldingen.

Het grootste probleem zit in de multi-tenant scheiding. **Alle klanten delen één `team_id`.** Registratie kan alleen bij een lege database, en uitnodigingen kopiëren het team van wie uitnodigt. Veel routes vallen terug op `team_id` als de header `X-Main-Site-ID` ontbreekt, of filteren alleen op `team_id`. Wie de header weglaat, krijgt dan dus het hele platform te zien. Bevindingen 1 t/m 4 komen allemaal hieruit voort en zijn lokaal bevestigd met de bestaande testopzet (in-memory MongoDB, geen live systemen).

## Bevindingen

### 1. [Kritiek] Site-admin kan accounts van andere klanten overnemen (zonder site-header) – OPGELOST
- **Bestand:** `backend/routers/users.py` regel 37 (`_find_user_in_context`), 129 (lijst-fallback), 227 (`get_temp_password`), 412 (`reset_user_password`), 479 (`_avatar_target`)
- **Wat is het risico?** Zonder `X-Main-Site-ID` gold de rol op het account zelf. Wie op één site als admin is uitgenodigd, heeft die rol ook account-breed. De gebruiker werd daarna gezocht op het gedeelde `team_id`. Een admin van site A kon zo bij elke gebruiker van elke klant: het tijdelijke wachtwoord van pas uitgenodigde mensen lezen, wachtwoorden resetten, het e-mailadres wijzigen, de account-brede rol aanpassen en alle gebruikers van het platform oplijsten. Ook mét header kon een site-admin het wachtwoord resetten van een netwerk-admin die lid is van zijn site.
- **Hoe zou een aanvaller dit gebruiken (concept):** Een klant-admin stuurt dezelfde API-call als de app, maar zonder site-header. Hij leest het tijdelijke wachtwoord van een nieuw uitgenodigde gebruiker bij een andere klant, logt daarmee in en stelt zelf 2FA in. Of hij zet het wachtwoord en e-mailadres van een bestaand account om.
- **Fix:** Zonder site zoeken alleen netwerk-/systeembeheerders nog via het team. De lijst zonder site toont alleen mensen die een site met je delen. Een site-admin kan geen netwerk-, systeem- of primaire admin meer beheren. Een profielfoto aanpassen kan alleen nog bij leden van de site waar je admin bent. Regressietests: `backend/tests/security/test_shared_team_scope.py`.

### 2. [Kritiek] Ontbrekende site-header = gegevens van alle klanten (systemisch) – ACTIE NODIG (aanbeveling)
- **Bestand:** onder andere `backend/routers/content.py` regel 268–276 (lijst) en 420 (`get_content_item`). Het patroon `current_user.get('team_id')` als fallback komt ±289 keer voor in 24 routers en services. Ook `backend/services/main_site_context.py` (`get_data_isolation_filter`), `backend/middleware/permission_middleware.py` regel 161–163 (geen header = geen controle) en `backend/services/auth.py` regel 242 (`_role_allows` valt zonder header terug op de account-brede rol).
- **Wat is het risico?** Lokaal bevestigd: een gebruiker met alleen het recht "artikel aanmaken" op site A leest via `GET /api/content` en `GET /api/content/{id}` zonder header de (concept)artikels van site B. Dezelfde fallback zit in shows, media, categorieën enzovoort. Afhankelijk van de route kan je ook schrijven of verwijderen.
- **Hoe zou een aanvaller dit gebruiken (concept):** Een ingelogde gebruiker van klant A haalt de site-header weg uit zijn requests en krijgt de data van alle klanten terug, of wijzigt die.
- **Fix (aanbeveling, niet toegepast omdat het de hele backend raakt):** Behandel de team-fallback centraal als "geen toegang" voor iedereen die geen netwerkbeheerder is. Bijvoorbeeld in `SiteAccessMiddleware`: voor de site-gebonden prefixen (`/api/content`, `/api/media`, `/api/shows`, `/api/users`, `/api/wordpress`, `/api/sites`, …) een 400 geven als de header ontbreekt en de gebruiker geen netwerkbeheerder is. Of laat `get_data_isolation_filter` in dat geval een filter teruggeven dat niets matcht. Test dit eerst tegen een kopie van productie, want routes die vandaag zonder header werken, gaan dan anders reageren. Gebruik de tests in `test_shared_team_scope.py` als voorbeeld en voeg per router een "zonder header"-test toe aan `test_cross_tenant.py`.

### 3. [Hoog] Formulierpagina's: inzendingen en pagina's van andere klanten bereikbaar – OPGELOST
- **Bestand:** `backend/routers/sites.py` regel 579 (`get_site_submissions`), 220 (`update_site`), 314 (`delete_site`), plus logo/header/audio/users/submissions-routes. Het id lekt via de publieke route op regel 801.
- **Wat is het risico?** Deze routes controleerden alleen het gedeelde `team_id`. Elke ingelogde gebruiker van om het even welke klant kon de formulierinzendingen van een andere klant lezen (persoonsgegevens van luisteraars). Admins konden formulierpagina's van andere klanten wijzigen of verwijderen. Het interne id van een pagina staat in het publieke antwoord van `/api/sites/public/{main}/{slug}`.
- **Hoe zou een aanvaller dit gebruiken (concept):** Het publieke formulier van een andere zender openen, het `id` uit het antwoord halen en daarmee `/api/sites/{id}/submissions` opvragen met een eigen login.
- **Fix:** Er is een nieuwe controle `_site_in_reach`. Een formulierpagina is alleen bereikbaar voor wie de bijbehorende main site mag openen (zelfde regel als `site_scope.can_open_site`). Dat geldt ook voor de lijst, `get_site`, `update_site` en `delete_site`.

### 4. [Hoog] XML-imports en agent-API-sleutels niet afgeschermd per site – OPGELOST
- **Bestand:** `backend/routers/xml_imports.py` regel 120 (`create_api_key`), 289 (`list_imports`), en de get/download/preview/delete-routes en het intrekken van sleutels.
- **Wat is het risico?** Elke ingelogde gebruiker kon alle XML-imports van alle klanten oplijsten, lezen en verwijderen. Hij kon ook een agent-API-sleutel aanmaken voor de site van een andere klant, en daarmee XML in die site uploaden of de imports ophalen. Sleutels van andere sites intrekken kon ook.
- **Hoe zou een aanvaller dit gebruiken (concept):** `GET /api/xml-imports` zonder filter geeft alles terug. Een sleutel aanmaken met het `main_site_id` van een andere klant geeft blijvende toegang via de agent-routes.
- **Fix:** Alles wat met imports en sleutels te maken heeft, vraagt nu dat je die main site mag openen. Zonder site mag alleen een systeembeheerder.

### 5. [Middel] Rol "max(account-rol, site-rol)" geeft admin-rechten op sites waar je geen admin bent – AANBEVELING
- **Bestand:** `backend/services/main_site_context.py` regel 173 (`get_effective_role`), gebruikt in `wordpress.py`, `content.py` en `users.py`. Ook `require_show_edit_permission` / `check_show_assignment` in `backend/services/auth.py` gebruikt alleen `user['role']`.
- **Wat is het risico?** Wie op site A als admin is uitgenodigd en op site B kijker is, is volgens deze functie admin op B. `PermissionMiddleware` vangt het grootste deel op (rollen zonder recht krijgen een 403). Waar een site-rol de feature wel toelaat, geldt de route-check die "admin" vraagt (WordPress-koppelingen, categorieën, profielfoto's) toch als geslaagd.
- **Fix (aanbeveling):** Gebruik de site-rol als de gebruiker lid is van die site, net zoals `_role_allows` in `services/auth.py` doet. Niet toegepast, omdat gebruikers met een eigen rol (custom role) dan toegang kunnen verliezen die ze vandaag via hun account-rol hebben. Dat moet je eerst nakijken.

### 6. [Middel] SSRF via WordPress-koppeling – OPGELOST (bij opslaan)
- **Bestand:** `backend/routers/wordpress.py` regel 82 (aanmaken), het bijwerken, en de test-route op regel 214 (geeft `response.text[:200]` terug op regel 357)
- **Wat is het risico?** Een site-admin kon als WordPress-adres `http://127.0.0.1:…` of een intern adres opgeven. De server deed dan requests naar het interne netwerk, met de WordPress-gegevens in de header, en de test-route toonde een stuk van het antwoord.
- **Hoe zou een aanvaller dit gebruiken (concept):** Interne diensten of metadata-endpoints aftasten via "verbinding testen".
- **Fix:** Bij aanmaken en wijzigen moet het adres voor niet-netwerkbeheerders naar een publiek IP wijzen (`assert_public_url`). Bestaande koppelingen en die van Koodh-netwerkbeheerders blijven werken. **Aanbeveling:** zet ook de `ssrf_request_hook` op de httpx-clients in `wordpress.py`, `content.py` en `services/wp_scheduler.py`. Dat beschermt ook tegen DNS-rebinding en tegen bestaande foute records. Kijk wel eerst na of er WordPress-sites op een intern adres draaien.

### 7. [Middel] Taakborden: kolommen en taken van andere sites wissen of lezen – OPGELOST
- **Bestand:** `backend/routers/task_boards.py` regel 187 (`delete_board`), 294 (`delete_column`) en de kolom-, taak-, commentaar- en bijlage-routes
- **Wat is het risico?** `delete_board` wiste alle kolommen en taken van een bord-id, ook als het bord niet op jouw site stond. Kolom-routes keken niet naar de site. Na een update werd een taak teruggelezen op alleen het id, zodat je taken van een andere site te zien kreeg.
- **Fix:** Er is een nieuwe controle `_board_or_404`: het bord moet op de huidige site staan. Taken en kolommen worden alleen via dat bord teruggelezen en verwijderd.

### 8. [Middel] CLI-toegang van één site kon platformbrede instellingen wijzigen – OPGELOST
- **Bestand:** `backend/routers/cli.py` regel 291 (`/zt-guard …`) en 1033 (`/users search`)
- **Wat is het risico?** Een site-admin met goedgekeurde CLI-toegang kon de ZeroTier-guard voor netwerkbeheerders uitzetten of het token ervan aanpassen. Met `/users search` zocht hij in alle gebruikers (naam en e-mail) van alle klanten, met een niet-ge-escapete regex.
- **Fix:** `/zt-guard` werkt alleen nog voor netwerk- en systeembeheerders. `/users search` zoekt voor site-CLI alleen in de leden van die site, en de zoekterm wordt ge-escapet.

### 9. [Middel] "Wachtwoord-beveiligde" formulierpagina's sturen hun inhoud naar iedereen – AANBEVELING
- **Bestand:** `backend/routers/sites.py` regel 801 (publieke GET) en 705/841 (`verify-password`)
- **Wat is het risico?** De publieke GET geeft de volledige pagina terug, ook als `password_protected` aan staat. Het wachtwoord wordt alleen in de browser gecontroleerd. `verify-password` heeft geen rate limit.
- **Fix (aanbeveling):** Bij een beveiligde pagina alleen naam en "beveiligd" teruggeven, en de inhoud pas na een geldig wachtwoord (bijvoorbeeld met een kort getekend token). Zet `enforce_rate_limit` op `verify-password` en laat `id`/`main_site_id` weg uit het publieke antwoord.

### 10. [Laag] GitHub Actions: standaard token-rechten en acties niet vastgepind – OPGELOST (rechten) / AANBEVELING (pinnen)
- **Bestand:** `.github/workflows/security.yml`
- **Wat is het risico?** Zonder `permissions:` krijgt `GITHUB_TOKEN` de standaardrechten van de repo. `gitleaks/gitleaks-action@v2` en de andere acties zijn op een tag vastgezet, niet op een commit-SHA.
- **Fix:** `permissions: contents: read, pull-requests: read` toegevoegd. **Aanbeveling:** pin de acties op hun volledige commit-SHA.

### 11. [Laag] WordPress-plugin – OPGELOST (deels)
- **Bestand:** `wordpress-plugin/clara-radio-schedule.php`
- **Wat is het risico?** Het attribuut `station` van de shortcode (in te stellen door elke auteur) ging ongecontroleerd in het API-pad en in de cache-sleutel. `/wp-json/proradio/v1/schedule-today-full/` is publiek en gebruikt geen cache, dus elke bezoeker veroorzaakt een request naar Clara. `clara_test_connection` heeft geen nonce. Dat valt mee: de route controleert `manage_options` en leest alleen. Output wordt correct ge-escapet en er zijn geen SQL-queries.
- **Fix:** `station` wordt nu tegen `mfy`/`grk`/`both` gecontroleerd. **Aanbeveling:** zet een transient-cache op de today-route en voeg `check_ajax_referer` toe aan de test-AJAX.

### 12. [Laag] Clickjacking-headers: Cloudflare Worker en nginx – AANBEVELING
- **Bestand:** `cloudflare-worker/subdomain-router.js` regel 161, `deploy/nginx-clara.conf` regel 30
- **Wat is het risico?** De worker verwijdert `X-Frame-Options` uit elk antwoord. API-antwoorden houden hun CSP `frame-ancestors 'self'`, maar voor de SPA-HTML hangt het af van nginx. In het nginx-fragment staat `add_header` in een `location`. Daardoor vallen alle `add_header`-regels van het server-blok weg voor `index.html` (zo werkt overerving in nginx), en index.html is precies de pagina met het loginscherm. De hostname in de 404-pagina van de worker wordt niet ge-escapet. Cloudflare laat alleen geldige hostnamen toe, dus dat is niet uit te buiten (Info).
- **Fix (aanbeveling):** Haal de `delete('X-Frame-Options')` weg, of vervang de header door een CSP `frame-ancestors`. Zet in `location = /index.html` ook `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` (en liefst een CSP) met `always`.

### 13. [Laag] Publieke stream-proxy zonder limiet – AANBEVELING
- **Bestand:** `backend/routers/stream_proxy.py` regel 42
- **Wat is het risico?** `/api/streams/{id}` is publiek en streamt eindeloos via de server (`Access-Control-Allow-Origin: *`). Dat kan voor bandbreedte-misbruik worden ingezet. De URL's staan vast, dus SSRF is hier niet mogelijk.
- **Fix (aanbeveling):** Laat inloggen verplicht zijn, of zet een rate limit en een limiet op het aantal gelijktijdige streams per IP.

### 14. [Laag] Frontend build-dependencies – AANBEVELING
- **Bestand:** `frontend/yarn.lock`
- **Wat is het risico?** `yarn audit` (productie-groep) geeft 35 meldingen (5 hoog, 28 middel, 2 laag), allemaal via `react-scripts`: serialize-javascript, svgo, webpack-dev-server/-middleware, css-what, glob, uuid. Ze raken de build en dev-server, niet de code die in de browser draait.
- **Fix (aanbeveling):** Op termijn weg van CRA/`react-scripts` (bijvoorbeeld naar Vite). Dat is een grote omschakeling, dus niet in deze branch.

### 15. [Info] Gitleaks-treffer in een test – geen actie
- **Bestand:** `backend/tests/security/test_noxdock.py` regel 265/268/273 (commit `cb1cfa5`)
- **Wat is het:** het wachtwoord `Ster…rd-1` voor een testgebruiker die alleen in de in-memory testdatabase bestaat (`lien@koodh.com`). Het is geen echt account en geen echte credential, dus roteren is niet nodig. Je kan het in `.gitleaks.toml` toelaten om ruis te vermijden.

### 16. [Info] Overige controles zonder bevinding
- Geen `.env`, private keys, Mongo-URL's met wachtwoord of JWT-secrets gevonden in de geschiedenis. `JWT_SECRET` is verplicht en tokens verlopen.
- `pip-audit -r backend/requirements.txt`: geen gekende kwetsbaarheden.
- Semgrep (lokale regels): niets nieuws van belang. ffmpeg draait via `create_subprocess_exec` met presigned S3-URL's, `dangerouslySetInnerHTML` escapet eerst, en `postMessage` in de Canva-pagina ververst alleen data.

### 17. [Middel] Geüpload SVG-bestand kan script uitvoeren op het domein van Clara – OPGELOST (run 21-12-2026)
- **Bestand:** `backend/middleware/security_headers.py` (CSP voor alle antwoorden), `backend/server.py` functie `get_editor_file_raw` (`/api/uploads/editor-files/raw/…`) en de andere `/api/uploads/…`-routes die lokaal opgeslagen bestanden serveren, `backend/services/global_protect.py` (`SUSPICIOUS_PATTERNS`) en `backend/services/security/malware_engines.py` (`SVG_Active_Content`)
- **Wat is het risico?** Elke gebruiker met uploadrecht mag SVG's opladen. De uploadscan zoekt daarin naar een vaste lijst van gevaarlijke woorden (`<script`, `onload`, `onclick`, …). Andere eventhandlers staan niet op die lijst en komen erdoor. De `raw`-route serveert het bestand vanaf het domein van Clara zelf, met een CSP die inline scripts toelaat. Wie zo'n bestand als pagina opent, voert het script uit binnen Clara, met de eigen sessie.
- **Hoe zou een aanvaller dit gebruiken (concept):** een gewone gebruiker laadt een aangepaste SVG op en stuurt de link naar een beheerder. Opent de beheerder die link, dan kan het script namens hem API-calls doen.
- **Fix:** elk SVG-antwoord krijgt nu een eigen CSP met `sandbox` en zonder scripts. Hetzelfde geldt voor HTML en XML uit de uploadmappen. Afbeeldingen via `<img>` blijven gewoon werken. Bestanden die via een S3-link geopend worden, staan op een ander domein en vielen al buiten dit risico.
- **Getest:** in een lokale Chromium met een proefbestand: met de oude header draait het script, met de nieuwe niet, en de afbeelding wordt nog getoond. Regressietests: `backend/tests/security/test_uploaded_svg.py`.

### 18. [Middel] Nieuw pin-endpoint: artikels van andere klanten vastpinnen en lezen zonder site-header – OPGELOST (run 21-12-2026, 15:38)
- **Bestand:** `backend/routers/content.py`, functie `pin_content_item` (`PUT /api/content/{id}/pin`), nieuw in commit `9881e15`
- **Wat is het risico?** Dit is een nieuwe plek met hetzelfde patroon als bevinding 2. Zonder `X-Main-Site-ID` zocht de route op het gedeelde `team_id`, en voor een account zonder team helemaal zonder filter. Wie account-breed minstens redacteur is, kon zo het artikel van een andere klant bovenaan diens nieuwscategorie zetten of losmaken. Het antwoord bevat ook het volledige artikel. Lokaal bevestigd met de in-memory testopzet.
- **Hoe zou een aanvaller dit gebruiken (concept):** een redacteur van klant B neemt het id van een artikel van klant A uit de publieke nieuws-API en stuurt de pin-aanvraag zonder site-header. Een oud artikel staat dan bovenaan op de site van klant A.
- **Fix:** zonder site-header mag alleen wie de site van het artikel zelf beheert (site-admin of netwerkbeheerder van die omgeving) nog pinnen. Alle anderen krijgen een 404. De app stuurt de header mee zodra een site gekozen is, dus voor gewone gebruikers verandert er niets. Regressietest: `test_without_site_header_no_pin_on_another_customers_article` in `backend/tests/security/test_pin_article.py`.
- **Let op:** de gewone lees- en wijzigroutes (`GET` en `PUT /api/content/{id}`) hebben hetzelfde gat nog. Dat is bevinding 2, die open blijft.

### 19. [Info] Nieuw Pillow-advies zonder fix (CVE-2026-137940 / GHSA-rr9w-vmjp-9cg9) – GEEN ACTIE NU (run 22-12-2026)
- **Bestand:** `backend/requirements.txt` regel 89 (`pillow==13.0.0`).
- **Wat is het risico?** Sinds de vorige run meldt pip-audit een nieuw advies voor Pillow 13.0.0. In `ImageMath` kan een deling of modulo van de kleinste 32-bit-waarde door -1 het proces laten crashen. Een aanvaller zou een speciaal gemaakte TIFF moeten aanleveren aan code die `ImageMath` met zo'n deling uitvoert. Deze backend gebruikt `ImageMath` nergens (gecontroleerd met grep in de hele repo), dus de kwetsbare code wordt niet bereikt.
- **Fix:** er is nog geen Pillow-versie met een fix. Bij de eerstvolgende Pillow-release (13.0.1 of later) de pin ophogen. Tot dan niets te doen.

### 20. [Info] Nieuwe domutils-adviezen in de build-tooling (react-scripts) – AANBEVELING (run 23-12-2026)
- **Bestand:** `frontend/package.json` (`react-scripts 5.0.1`), `frontend/yarn.lock`; vastgesteld met `yarn audit --groups dependencies`.
- **Wat is het risico?** Op 22-12-2026, na de vorige run, verschenen vijf nieuwe adviezen voor `domutils` tot en met 4.0.2: GHSA-42h4-gpjh-8xhf en GHSA-67qx-9g9r-35qr (hoog) en GHSA-pvqx-4ghw-x6gp, GHSA-5pwf-qwq7-cwxj en GHSA-f3vc-4w2g-4762 (middel). Het gaat telkens om veel CPU-gebruik of een stack overflow bij het verwerken van extreem diep geneste of brede HTML/XML. `domutils` komt hier alleen binnen via de build-keten van `react-scripts` (`svgo` → `css-select` en `html-webpack-plugin` → `pretty-error` → `renderkid` → `css-select`). Die code draait alleen tijdens `yarn build`/`yarn start` op de eigen SVG-, CSS- en HTML-bestanden van het project en zit niet in de bundle die bezoekers krijgen.
- **Hoe zou een aanvaller dit gebruiken (concept):** alleen door een kwaadaardig, extreem genest SVG- of HTML-bestand in het project of in een dependency te krijgen, zodat de build vastloopt of crasht. Geen risico voor bezoekers of voor de draaiende app.
- **Fix (aanbeveling):** de fix zit pas in `domutils` 4.1.0, een major-sprong ten opzichte van de 1.x/2.x die `css-select` hier verwacht. Een geforceerde `resolutions`-regel kan de build breken, dus niet toegepast. Neem dit mee in de geplande overstap van CRA/`react-scripts` naar Vite (zie bevinding 14).

### 21. [Laag] Clara Frames-verbindingssleutel: geen grens op het aantal endpoints en de schijfruimte – AANBEVELING (run 24-12-2026)
- **Bestand:** `backend/routers/video_link.py` regel 98–108 (`studio_create_endpoint`) en 111–128 (`studio_add_piece`); `backend/services/live_video.py` regel 21–25 (`KEEP = 12`, `MAX_PIECE_BYTES = 32 MB`) en 62–91 (`add_piece`).
- **Wat is het risico?** Wie een verbindingssleutel heeft, kan onbeperkt nieuwe video endpoints aanmaken en naar elk ervan stukjes video sturen. Per endpoint blijven tot 12 stukjes van max. 32 MB op de schijf staan (±384 MB), ook nadat de uitzending gestopt is, tot iemand het endpoint verwijdert. Er is geen rate limit op deze routes en een sleutel verloopt nooit. Met een gelekte sleutel (bv. uit een config-bestand op een studio-pc) kan iemand zo de schijf van de productiehost vullen, waarna Clara en andere containers op dezelfde host stoppen met schrijven.
- **Hoe zou een aanvaller dit gebruiken (concept):** met een gelekte sleutel in een lus endpoints aanmaken en naar elk 12 geldige MPEG-TS-stukjes van 32 MB sturen, tot de schijf vol is.
- **Wat goed zit:** sleutels zijn 256 bit willekeurig en enkel als SHA-256-hash bewaard; een sleutel werkt alleen voor de eigen site (getest); het beheren van sleutels vraagt editor/admin op die site en `SiteAccessMiddleware` controleert de site-header; de bestandsnamen in de publieke route zijn met een strikte regex afgeschermd tegen path traversal; de spelerpagina heeft een CSP met nonce en de titel en poster worden correct ge-escaped; `serialize_video` geeft het interne `live`-veld niet terug.
- **Fix (aanbeveling, niet toegepast omdat het gedrag voor de studio kan veranderen):** een maximum aantal endpoints per site dat via een sleutel aangemaakt mag worden (bv. 20); `MAX_PIECE_BYTES` verlagen naar wat een stuk van ±4 seconden echt nodig heeft (bv. 8 MB); de bestanden van een endpoint wissen zodra de uitzending stopt of na `LIVE_FOR * 2` seconden zonder nieuw stuk; een rate limit op `/api/video-link/*`; en optioneel een vervaldatum of "laatst gebruikt"-opkuis voor sleutels.

### 22. [Laag] CSP van de publieke videospeler laat scripts van heel `www.gstatic.com` toe – AANBEVELING (run 24-12-2026, 18:38)
- **Bestand:** `backend/services/live_video.py` regel 286 (`script-src 'nonce-…' https://www.gstatic.com`) in `player_page`.
- **Wat is het risico?** Voor de Chromecast-knop mag de spelerpagina nu elk script van `https://www.gstatic.com` laden, niet alleen het Cast-script. Op dat domein staan ook andere publieke Google-bibliotheken (bv. oude AngularJS-bundels) die gekend zijn als manier om een CSP te omzeilen. De CSP is hier de tweede verdedigingslinie: zolang de pagina geen HTML-injectie heeft, is er geen direct misbruik. De titel en poster worden correct ge-escaped (`script_text`, getest), dus vandaag is er geen injectiepunt bekend.
- **Hoe zou een aanvaller dit gebruiken (concept):** als er ooit een HTML-injectie in de spelerpagina sluipt (bv. via een nieuw veld), kan een aanvaller een `<script src>` naar een gadget-bibliotheek op `www.gstatic.com` invoegen en zo toch JavaScript uitvoeren op het domein van de Clara-backend, ondanks de nonce.
- **Fix (aanbeveling, niet toegepast omdat Chromecast hier niet te testen is en een te strikt pad de cast-knop breekt):** `https://www.gstatic.com` vervangen door de mappen die het Cast SDK echt gebruikt, bv. `https://www.gstatic.com/cv/js/sender/ https://www.gstatic.com/cast/sdk/libs/`, en daarna in Chrome met een Chromecast testen of de knop nog werkt (kijk in de console naar CSP-meldingen).

### 23. [Info] Publieke HLS-playlist en videostukjes met `Access-Control-Allow-Origin: *` – GEEN ACTIE (run 24-12-2026, 18:38)
- **Bestand:** `backend/routers/video_link.py` regel 140 (`ANY_SITE`), 166 en 176.
- **Beoordeling:** nodig omdat een Chromecast de video ophaalt vanaf een pagina van Google. De routes waren al publiek (zonder login), geven geen cookies of andere gebruikersgegevens mee en `allow-credentials` staat niet aan. De bestandsnaam blijft met een strikte regex (`fullmatch`) afgeschermd tegen path traversal. Andere sites kunnen de stream nu ook rechtstreeks in hun eigen speler gebruiken; dat kon via de embedbare speler (`frame-ancestors *`) al. Bijkomend nagekeken zonder bevinding: de nieuwe `?card=1`-modus, `LiveCardVideo` (iframe naar de eigen speler), de nieuwe 20-secondenpolling op `/api/videos` (met de bestaande auth-headers) en het dynamisch laden van het Cast-script pas na een klik.

### 24. [Laag] Aanmelden met wachtwoord verraadt bij staff-accounts of het wachtwoord juist is – AANBEVELING (run 28-12-2026)
- **Bestand:** `backend/routers/auth.py` regel 231–235 (`login`), en `backend/services/noxdock.py` (`closed`, `is_staff`).
- **Wat is het risico?** Sinds commit `067bafb` weigert Clara elke wachtwoord-login van een netwerkbeheerder of Koodh Support-account zodra de eerste collega via Noxdock binnenkwam. Die weigering (403 "sign in through Noxdock") komt pas ná een juist wachtwoord. Een fout wachtwoord geeft 401 "Invalid credentials". Het verschil vertelt dus of een geraden of gelekt wachtwoord klopt, zonder dat 2FA nodig is. Bij een niet-gekoppeld account zegt de melding ook dat het om een staff-account gaat. Aanmelden lukt er niet mee: de sessie wordt overal geweigerd (`session_allowed`). Het risico is dus beperkt tot het bevestigen van wachtwoorden die mogelijk elders hergebruikt worden. Rate limiting, lockout en de landenfilter blijven gelden en beperken het verder.
- **Hoe zou een aanvaller dit gebruiken (concept):** Iemand probeert een lijst gelekte wachtwoorden op het e-mailadres van een netwerkbeheerder. Het antwoord 403 in plaats van 401 bevestigt het juiste wachtwoord, dat hij daarna op andere diensten (bv. Microsoft 365) probeert.
- **Fix (aanbeveling, niet toegepast omdat het de melding voor je collega's verandert):** Voor staff-accounts hetzelfde antwoord geven als bij een fout wachtwoord, of de staff-check vóór de wachtwoordcontrole doen met een algemene melding ("Netwerkbeheerders en Koodh Support melden zich aan via Noxdock") die ook komt bij een fout wachtwoord. Daarnaast: de wachtwoorden van staff-accounts die nu enkel via Noxdock binnenkomen, kun je op een lange willekeurige waarde zetten. Dan heeft het raden geen zin meer.
- **Noot bij bevinding 2:** `ebac50a` voegt in `backend/middleware/site_access.py` een centrale controle toe: wie maar één site heeft, krijgt die site automatisch als header; wie meerdere sites heeft, krijgt 400 op de lijsten in `NEEDS_SITE`; en een ID van een item van een andere site in de URL (`OWNED`: content, shows, media, series, occurrences, RDS, sites, XML-imports) geeft 404. Dat dekt het voorbeeld uit bevinding 2 (`GET /api/content` en `/api/content/{id}`). De controle werkt enkel bij een `Authorization: Bearer`-header, en routes buiten `OWNED`/`NEEDS_SITE` die nog op `team_id` terugvallen, zijn niet allemaal gedekt. Bevinding 2 blijft daarom open, met lager risico.

### 25. [Info] gitleaks: testwachtwoorden in `backend/tests/security/test_noxdock.py` – GEEN ACTIE (run 28-12-2026)
- **Bestand:** `backend/tests/security/test_noxdock.py` regel 322 en 327.
- **Wat is het risico?** gitleaks (`generic-api-key`) markeert twee wachtwoorden in de nieuwe test. Het zijn placeholders voor testgebruikers op `example.test` in een in-memory testdatabase, geen echte geheimen. De CI-job "Secrets scan" slaagt op deze branch.
- **Fix:** Geen. Wil je dat een volledige historiescan met gitleaks ook lokaal schoon blijft, voeg dan de twee fingerprints toe aan `.gitleaksignore`, zoals eerder voor `test_shared_team_scope.py`.

### 26. [Info] node-forge 1.4.4 in de dev-server-keten (react-scripts) – OPGELOST (run 29-12-2026)
- **Bestand:** `frontend/yarn.lock` (`node-forge@^1`, via `react-scripts` → `webpack-dev-server` → `selfsigned`).
- **Wat is het risico?** Sinds de vorige run zijn er nieuwe adviezen voor node-forge tot en met 1.4.5, o.a. GHSA-9qhm-wq3j-j774 en GHSA-q5xr-2c22-5qfr (hoog volgens de advisory): een hostnaamcontrole die `subjectAltName` negeert en certificaten die gewijzigd kunnen worden zonder dat de handtekening ongeldig wordt. node-forge maakt hier alleen het self-signed certificaat voor `yarn start` met HTTPS; de app zelf en de productiebuild gebruiken het niet.
- **Hoe zou een aanvaller dit gebruiken (concept):** in deze opzet niet realistisch; de fouten zijn pas bruikbaar als een programma met node-forge certificaten van anderen controleert.
- **Fix:** alleen de lockfile bijgewerkt naar node-forge 1.6.0 (binnen het bestaande bereik `^1`, geen wijziging in `package.json`). Build getest, zie de update bovenaan.

### 27. [Info] Nieuw advies voor webpack-dev-middleware in de dev-server (react-scripts) – AANBEVELING (run 29-12-2026)
- **Bestand:** `frontend/package.json` (`react-scripts 5.0.1` → `webpack-dev-server 4` → `webpack-dev-middleware 5.3.4`) en `frontend/yarn.lock`; vastgesteld met `yarn audit --groups dependencies`.
- **Wat is het risico?** GHSA-g84c-rxfj-3j2c (hoog volgens de advisory): path traversal in webpack-dev-middleware vóór 7.4.6 als `publicPath` niet op een `/` eindigt. Dit pakket draait alleen tijdens `yarn start` (de lokale dev-server) en zit niet in de productiebuild die bezoekers krijgen. CRA zet `publicPath` standaard op `/`, dus de kwetsbare situatie doet zich hier normaal niet voor.
- **Hoe zou een aanvaller dit gebruiken (concept):** iemand die de dev-server van een ontwikkelaar kan bereiken (bv. op hetzelfde netwerk) vraagt met een gemanipuleerd pad bestanden buiten de buildmap op. Niet van toepassing op productie.
- **Fix (aanbeveling):** de fix zit pas in de 7.x-reeks, die niet samengaat met `webpack-dev-server 4` uit `react-scripts`. Een geforceerde `resolutions`-regel breekt de dev-server, dus niet toegepast. Meenemen in de overstap van CRA naar Vite; tot dan de dev-server niet op een publiek of gedeeld netwerk draaien.

### 28. [Info] Vijf nieuwe adviezen voor html-minifier-terser in de build-keten (react-scripts), nog zonder fix – AANBEVELING (run 30-12-2026)
- **Bestand:** `frontend/package.json` (`react-scripts 5.0.1` → `html-webpack-plugin 5` → `html-minifier-terser 6.1.0`) en `frontend/yarn.lock`; vastgesteld met `yarn audit --groups dependencies`. Wordt alleen tijdens `yarn build` toegepast op `frontend/public/index.html`.
- **Wat is het risico?** Op 30-12-2026 gepubliceerd voor alle versies t/m 8.0.0, nog zonder gepatchte versie: GHSA-8hjf-fpv2-qp3w / CVE-2026-162110 (hoog volgens de advisory: trage reguliere expressies, een klein gemaakt HTML-document blokkeert de minifier seconden tot minuten) en vier adviezen (middel) waarbij onschuldig ogende invoer na het minifyen HTML wordt die scripts uitvoert: GHSA-rhj3-8v7v-9x9v (`noscript`/`noframes`/`noembed`), GHSA-8qm5-hj8f-2jcg (misvormde markup), GHSA-64vc-xmc6-68xc (`minifyURLs` maakt van een same-origin-URL een `javascript:`-link) en GHSA-w94h-pxwq-2r67 (`processScripts`). CRA minifiet enkel het eigen `public/index.html` (met o.a. `minifyCSS`, `minifyJS` en `minifyURLs` aan). Dat is vaste, zelfgeschreven HTML uit de repo, zonder invoer van bezoekers of derden. De minifier draait niet in productie en zit niet in de bundel.
- **Hoe zou een aanvaller dit gebruiken (concept):** alleen wie `public/index.html` zelf kan aanpassen (en dus al schrijfrechten op de repo heeft) kan HTML aanleveren die na het minifyen anders uitvalt dan bedoeld, of de build laten vastlopen. Voor bezoekers van de site is er vandaag geen aanvalspad.
- **Fix (aanbeveling):** er bestaat nog geen versie met een fix, dus een `resolutions`-regel helpt niet; niets aangepast. Meenemen in de overstap van CRA naar Vite (Vite gebruikt html-minifier-terser standaard niet), of zodra er een gepatchte release is die versie via `resolutions` vastzetten. Tot dan in `public/index.html` geen ge-escapete `</script>`- of `</noscript>`-varianten en geen `javascript:`-achtige URL's toevoegen.

### 29. [Info] Nieuwe adviezen voor `ws` in de dev- en testketen – OPGELOST (run 31-12-2026)
- **Bestand:** `frontend/yarn.lock` (`ws@^7.4.6` en `ws@^8.13.0`; komt binnen via `react-scripts` → `webpack-dev-server` en via `jest` → `jsdom`)
- **Wat is het risico?** Op 30 en 31-12-2026 gepubliceerd, volgens de advisories "hoog": GHSA-rx28-c24h-x234 (geheugen opgebruiken via vastgehouden buffers), GHSA-w7p6-25gg-jppr (crash door een onopgevangen TypeError bij het parsen van frames), GHSA-25qv-j4h4-x525 (event loop blokkeren bij het parsen van frames) en GHSA-8862-65x6-997w (decompressie die niet stopt nadat de limiet overschreden is). Alle gaan over denial of service op een WebSocket-verbinding. In deze repo zit `ws` alleen in de devserver (`yarn start`) en in de testomgeving (jsdom). Het komt niet in de bundel die bezoekers krijgen en draait niet in productie. Daarom Info.
- **Hoe zou een aanvaller dit gebruiken (concept):** alleen tegen een ontwikkelaar die de devserver op een netwerk draait: met gemanipuleerde WebSocket-frames het dev-proces laten vastlopen of crashen. Er is geen pad naar de live site.
- **Fix:** in `frontend/yarn.lock` `ws` binnen dezelfde major opgetrokken: 7.5.14 → 7.5.16 en 8.23.1 → 8.23.4 (patchreleases; `package.json` is niet gewijzigd). `yarn audit` toont daarna geen `ws`-adviezen meer. `yarn install --frozen-lockfile`, `yarn test` en `yarn build` slagen.

### 30. [Info] Drie extra adviezen voor html-minifier-terser, aanvulling op bevinding 28 – AANBEVELING (run 31-12-2026)
- **Bestand:** `frontend/package.json` (`react-scripts 5.0.1` → `html-webpack-plugin 5` → `html-minifier-terser 6.1.0`)
- **Wat is het risico?** Naast de vijf adviezen uit bevinding 28 staan er nu nog drie open voor alle versies t/m 8.0.0, alle drie zonder gepatchte versie: GHSA-fqqw-8w82-9whr (hoog volgens de advisory: template-injectie via ge-escapete template-delimiters), GHSA-xj2w-hgmw-33h3 (middel: XSS via CSS- en JavaScript-escapes in attributen) en GHSA-xwg2-h89f-j6f4 (middel: de standaard `ignoreCustomFragments` kunnen tekst binnen scripts verkeerd behandelen). Ze zijn kort na de vijf eerste gepubliceerd en stonden nog niet in het rapport van de vorige run. Net als bij bevinding 28 minifiet de build alleen het eigen `public/index.html`, zonder invoer van bezoekers of derden. De minifier draait niet in productie.
- **Hoe zou een aanvaller dit gebruiken (concept):** alleen wie `public/index.html` zelf kan aanpassen (en dus al schrijfrechten op de repo heeft). Voor bezoekers is er geen aanvalspad.
- **Fix (aanbeveling):** zelfde als bevinding 28: niets aan te passen zolang er geen gepatchte release is; meenemen in de overstap van CRA naar Vite.

## Build- en testresultaten (na de fix)
- **Run 31-12-2026:** alleen `frontend/yarn.lock` gewijzigd (`ws`). `yarn install --frozen-lockfile` geslaagd (integriteit gecontroleerd), `yarn test` geslaagd (geen falende tests); `yarn build` geslaagd ("Compiled with warnings": bestaande lint-waarschuwingen, niet door deze wijziging). Backend niet gewijzigd.

**Run 28-12-2026 18:38:** geen code gewijzigd door deze run. CI op `main` (`ebac50a`) en op deze branch: "Secrets scan" geslaagd; "Security tests and dependency audit" mislukt op beide (248 geslaagd, 2 mislukt, 16 errors). De errors en één mislukking komen van de rate limiter tijdens de testrun (`Rate limit exceeded` in `test_video_link.py` en `test_xss.py`); de andere mislukking is `test_support_queue.py::test_taking_a_ticket_puts_it_in_progress_and_wrap_up_closes_mine` (`'open' == 'searching'`). Dat zit al op `main` en komt niet van deze branch. De nieuwe tests `test_noxdock.py` en `test_other_site.py` slagen.
- **Run 24-12-2026 18:38 (na de merge van `main`):** merge conflictvrij. `backend/tests/security`: **240 geslaagd** (inclusief de nieuwe CORS- en `?card=1`-checks in `test_video_link.py`). Frontend en dependencies niet gewijzigd door deze branch, dus niet opnieuw gebouwd. Nieuwe commits met een patroonzoektocht op geheimen nagekeken: niets gevonden.
- **Run 24-12-2026 12:38 (na de merge van `main`):** merge conflictvrij (`backend/middleware/security_headers.py` automatisch samengevoegd). `backend/tests/security`: **240 geslaagd**, inclusief de nieuwe `test_video_link.py` (cross-site-sleutel, rechten op sleutels, spelerpagina). Frontend en dependencies niet gewijzigd door deze branch, dus niet opnieuw gebouwd. Gitleaks en semgrep waren in deze sessie niet beschikbaar; de nieuwe commit is met een patroonzoektocht op geheimen nagekeken (niets gevonden).
- **Run 23-12-2026 (na de merge van `main`):** de merge was conflictvrij en raakt alleen twee frontend-bestanden die deze branch niet wijzigt. `yarn install --frozen-lockfile` en `craco build` (frontend) geslaagd. Backend ongewijzigd ten opzichte van de vorige run, dus de securitytestsuite is niet opnieuw gedraaid.
- **Run 21-12-2026, 15:38:** `backend/tests/security`: **224 geslaagd**. De nieuwe test faalt zonder de fix en slaagt ermee. `ruff check`: evenveel meldingen als op `main`. `pip-audit`: geen gekende kwetsbaarheden. `yarn audit`: ongewijzigd (35 meldingen). Frontend-build: geslaagd, met bestaande lintwaarschuwingen (met `CI=true` stopt de build op die waarschuwingen; de frontend is in deze branch zelf niet aangepast). Geheimen: patroonzoektocht over de commits sinds 19-12 op alle branches, niets gevonden. Gitleaks en semgrep zijn in deze run niet gebruikt.
- **Run 21-12-2026:** `backend/tests/security`: **217 geslaagd** (215 + 2 nieuwe). `pip-audit`: geen gekende kwetsbaarheden. `yarn audit`: ongewijzigd (35 meldingen, allemaal via `react-scripts`).
- `backend/tests/security`: **215 geslaagd** (baseline op `main`: 208). De 7 nieuwe tests in `test_shared_team_scope.py` falen op `main` en slagen op deze branch.
- `python -m py_compile` op alle gewijzigde bestanden: OK. `ruff check` op de gewijzigde bestanden: geen nieuwe meldingen ten opzichte van `main` (zelfde aantal of minder).
- `php -l wordpress-plugin/clara-radio-schedule.php`: geen syntaxfouten. Workflow-YAML: geldig.
- De andere backend-tests (`backend/tests/test_*.py`) praten met een draaiende server via een URL en zijn daarom niet uitgevoerd. De frontend is niet gewijzigd en niet gebouwd.

## Wat nog bij jou ligt
- **Bevinding 2 (Kritiek):** het "geen site-header"-gat centraal dichtzetten. Dit is de belangrijkste openstaande actie.
- Bevinding 5: `get_effective_role` op de site-rol baseren, na een check van de custom roles.
- Bevinding 6: de SSRF-hook ook op de uitgaande WordPress-requests zetten, en kijken of er bestaande WordPress-koppelingen naar interne adressen wijzen.
- Bevinding 9: beveiligde formulierpagina's server-side afschermen en `verify-password` rate-limiten.
- Bevindingen 10–14: acties pinnen op SHA, headers in nginx en de worker, de stream-proxy beperken, migreren weg van `react-scripts`.
- Geen secrets om te roteren in deze repo (gitleaks-treffer is een testwaarde). Een history rewrite is niet nodig.
- Aanbeveling: nieuwe `domutils`-adviezen (bevinding 20) meenemen in de overstap naar Vite.
- Aanbeveling (bevinding 21): grenzen zetten op wat een Clara Frames-verbindingssleutel mag aanmaken en op de schijf mag achterlaten.
- Aanbeveling (bevinding 22): de CSP van de videospeler beperken tot de mappen van het Cast SDK en daarna Chromecast testen.
- Aanbeveling (run 29-12-2026): het nieuwe webpack-dev-middleware-advies (GHSA-g84c-rxfj-3j2c) meenemen in de overstap van CRA/`react-scripts` naar Vite.
- Aanbeveling (run 30-12-2026): de nieuwe html-minifier-terser-adviezen (bevinding 28, nog zonder fix) meenemen in de overstap van CRA/`react-scripts` naar Vite.
- Aanbeveling (run 31-12-2026): de drie extra html-minifier-terser-adviezen (bevinding 30, nog zonder fix) meenemen in de overstap van CRA/`react-scripts` naar Vite.

---
⚠️ Niet mergen of deployen zonder akkoord van Yannick.
