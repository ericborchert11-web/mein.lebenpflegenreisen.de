// ───────────────────────────────────────────────────────
// LPR · Shared App Module · app.js
// Phase 2: Auth läuft gegen Supabase (Frankfurt-Region)
// ───────────────────────────────────────────────────────

(function(global) {
  'use strict';

  const KEYS = {
    session:      'lpr-session-v2',
    signups:      'lpr-schichtplan-v1',
    availability: 'lpr-sitzwachen-avail-v1',
    bookings:     'lpr-sitzwachen-book-v1',
    clinics:      'lpr-sitzwachen-clinics-v1',
    clinicSession:'lpr-sw-clinic-session-v1',
    claims:       'lpr-claims-v1',
    textSize:     'lpr-text-size',
    contrast:     'lpr-contrast',
    ls:           'lpr-ls'
  };

  function load(key, def) {
    try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch(e) { return def; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch(e) { console.error('Storage full', e); return false; }
  }
  function del(key) { try { localStorage.removeItem(key); } catch(e) {} }

  function escape(s) {
    const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML;
  }
  function formatEUR(n) {
    return new Intl.NumberFormat('de-DE', {style:'currency', currency:'EUR'}).format(n);
  }
  function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  function keyToDate(k) {
    const [y,m,d] = k.split('-').map(Number);
    return new Date(y, m-1, d);
  }
  function formatDateRange(s, e) {
    const a = new Date(s).toLocaleDateString('de-DE', {day:'2-digit', month:'short'});
    const b = new Date(e).toLocaleDateString('de-DE', {day:'2-digit', month:'short', year:'numeric'});
    return `${a} – ${b}`;
  }

  const ROLE_FE_TO_BE = { ehrenamt: 'volunteer', klinik: 'clinic', admin: 'board' };
  const ROLE_BE_TO_FE = { volunteer: 'ehrenamt', clinic: 'klinik', board: 'admin' };

  async function sb() {
    if (global.LPRSupabase) return global.LPRSupabase;
    return await ensureSupabaseReady();
  }

  const SUPABASE_URL = 'https://makvwfznbwpjdzmuegoq.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_xF5YO04FE3Xjtl-133cLKw_C9fVs3Y3';

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Failed to load ' + src));
      document.head.appendChild(s);
    });
  }

  let _readyPromise = null;
  function ensureSupabaseReady() {
    if (_readyPromise) return _readyPromise;
    _readyPromise = (async () => {
      if (!global.supabase || !global.supabase.createClient) {
        await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js');
      }
      if (!global.LPRSupabase) {
        global.LPRSupabase = global.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            storageKey: 'lpr-auth-session'
          }
        });
        console.log('[LPR] Supabase-Client initialisiert (dynamisch)');
      }
      return global.LPRSupabase;
    })();
    return _readyPromise;
  }

  function getSession() { return load(KEYS.session, null); }

  // Cross-Subdomain Hint-Cookie auf .lebenpflegenreisen.de
  // KEIN Auth-Token — nur ein UX-Hinweis für die WordPress-Seite,
  // damit sie eingeloggte Besucher als solche erkennt und einen
  // "Mein Bereich"-Button statt "Anmelden" anzeigen kann.
  // Format: lpr_hint=<role>:<firstname>; max-age=30 Tage
  function setHintCookie(role, name) {
    try {
      const host = window.location.hostname;
      // Nur produktiv setzen (nicht auf localhost o. ä.)
      if (!host.endsWith('lebenpflegenreisen.de')) return;
      const firstName = (name || '').split(' ')[0].slice(0, 40);
      const value = encodeURIComponent((role || '') + ':' + firstName);
      const maxAge = 60 * 60 * 24 * 30; // 30 Tage
      document.cookie = 'lpr_hint=' + value
        + '; domain=.lebenpflegenreisen.de'
        + '; path=/'
        + '; max-age=' + maxAge
        + '; SameSite=Lax'
        + (location.protocol === 'https:' ? '; Secure' : '');
    } catch(e) { console.warn('[LPR] setHintCookie:', e); }
  }
  function clearHintCookie() {
    try {
      const host = window.location.hostname;
      if (!host.endsWith('lebenpflegenreisen.de')) return;
      document.cookie = 'lpr_hint=; domain=.lebenpflegenreisen.de; path=/; max-age=0; SameSite=Lax'
        + (location.protocol === 'https:' ? '; Secure' : '');
    } catch(e) {}
  }

  function setSession(profile, supabaseSession) {
    if (!profile || !supabaseSession) { clearSession(); return null; }
    const s = {
      id:             profile.id,
      email:          (profile.email || '').toLowerCase(),
      name:           profile.full_name || null,
      role:           ROLE_BE_TO_FE[profile.role] || 'ehrenamt',
      status:         profile.status || 'pending',
      personalnummer: profile.personalnummer || null,      vereinsnummer:  profile.vereinsnummer  || null,
      loginAt:        new Date().toISOString()
    };
    save(KEYS.session, s);
    setHintCookie(s.role, s.name);
    return s;
  }

  function clearSession() { del(KEYS.session); del(KEYS.clinicSession); clearHintCookie(); }

  async function refreshSessionCache() {
    try {
      const { data: { session: sbSession } } = await (await sb()).auth.getSession();
      if (!sbSession) { clearSession(); return null; }
      const { data: profile, error } = await (await sb())
        .from('profiles')
        .select('id, email, full_name, role, status, personalnummer, vereinsnummer')
        .eq('id', sbSession.user.id)
        .single();
      if (error || !profile) { clearSession(); return null; }
      return setSession(profile, sbSession);
    } catch(e) {
      console.warn('[LPR] refreshSessionCache failed:', e);
      return null;
    }
  }

  async function logout() {
    try { await (await sb()).auth.signOut(); } catch(e) { console.warn('signOut:', e); }
    clearSession();
  }

  function getUser(email) {
    const s = getSession();
    if (s && s.email === (email || '').toLowerCase()) return s;
    return null;
  }

  async function register({ email, password, name, role, extra }) {
    email = (email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Bitte gültige E-Mail eingeben.' };

    // Kliniken melden sich seit Etappe 5 ueber submitClinicApplication() an —
    // die Anmeldung landet in clinic_applications, ein Auth-Konto entsteht
    // erst bei der Vorstandsfreigabe. Vorher rief dieser Zweig hier
    // signInWithOtp mit shouldCreateUser: true auf und legte das Konto schon
    // bei der Anmeldung an, bevor irgendjemand geprueft hatte, ob die Klinik
    // echt ist — genau das ersetzt diese Etappe. register() lehnt den Fall
    // jetzt bewusst ab, statt still auf einen anderen Weg auszuweichen: ruft
    // noch jemand register() mit role: 'klinik' auf, ist das ein veralteter
    // Aufrufer, und das soll auffallen.
    if (role === 'klinik') {
      return { ok: false, error: 'Kliniken melden sich über das Klinik-Anmeldeformular an, nicht über register(). Bitte LPR.submitClinicApplication() verwenden.' };
    }

    if (!password || password.length < 8) return { ok: false, error: 'Passwort muss mindestens 8 Zeichen lang sein.' };
    if (!name || name.trim().length < 2) return { ok: false, error: 'Bitte Namen eingeben.' };
    if (!['ehrenamt','admin'].includes(role)) return { ok: false, error: 'Ungültige Rolle.' };

    const beRole = ROLE_FE_TO_BE[role];

    try {
      const { data, error } = await (await sb()).auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: name.trim(),
            role: beRole
          },
          emailRedirectTo: window.location.origin + '/login.html'
        }
      });

      if (error) {
        if (error.message && error.message.toLowerCase().includes('already')) {
          return { ok: false, error: 'Ein Konto mit dieser E-Mail existiert bereits. Bitte einloggen.' };
        }
        return { ok: false, error: error.message || 'Registrierung fehlgeschlagen.' };
      }

      /*
       * BEREITS REGISTRIERT — und Supabase sagt es nicht.
       *
       * Bei einer schon vorhandenen, bestaetigten Adresse liefert signUp
       * KEINEN Fehler. Das ist Absicht: sonst koennte jeder durchprobieren,
       * welche Adressen ein Konto haben. Erkennbar ist der Fall nur daran,
       * dass der zurueckgegebene Benutzer eine LEERE identities-Liste hat.
       *
       * Ohne diese Pruefung lief der Ablauf auf die Bestaetigungsseite und
       * versprach eine Freigabe "innerhalb von 1-2 Werktagen" — fuer ein Konto,
       * das es laengst gibt und das niemand freischalten wird. Am 25.08.2026
       * beim Webhook-Test aufgefallen: die Erfolgsseite erschien, in profiles
       * stand aber ein Eintrag vom 11.06.
       *
       * Der Schutz gegen das Ausspaehen von Adressen wird damit aufgegeben.
       * Bewusst: Bei einem Verein mit vierzig Mitgliedern wiegt eine stille
       * Sackgasse fuer die betroffene Person schwerer als die Auskunft, dass
       * eine Adresse hier ein Konto hat.
       */
      const identitaeten = data && data.user && data.user.identities;
      if (Array.isArray(identitaeten) && identitaeten.length === 0) {
        return {
          ok: false,
          error: 'Für diese E-Mail gibt es bereits ein Konto. Bitte melden Sie sich an — oder setzen Sie Ihr Passwort zurück, falls Sie es nicht mehr wissen.'
        };
      }

      return {
        ok: true,
        pending: true,
        message: 'Registrierung erfolgreich eingereicht. Sie erhalten eine Bestätigungs-E-Mail. Anschließend prüft der Vorstand Ihre Anfrage und schaltet Ihr Konto frei.'
      };
    } catch(e) {
      console.error('[LPR] register failed:', e);
      return { ok: false, error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  /**
   * Passwort zuruecksetzen — ohne Umweg ueber den Vorstand.
   *
   * Vorher stand unter dem Anmeldefeld "Passwort vergessen? — Schreib uns kurz,
   * wir setzen es zurueck." Das ist Handarbeit an einer Stelle, an der Supabase
   * den Weg fertig mitbringt, und es liest sich als Bastelloesung genau dort,
   * wo man gerade Kontodaten anvertrauen soll.
   *
   * MELDET IMMER ERFOLG, auch wenn es die Adresse nicht gibt. Eine ehrliche
   * Fehlermeldung waere hier ein Auskunftsdienst darueber, wer ein Konto hat.
   */
  async function requestPasswordReset(email) {
    email = (email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, error: 'Bitte gültige E-Mail eingeben.' };
    }
    try {
      await (await sb()).auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + '/passwort-neu.html'
      });
      return { ok: true };
    } catch (e) {
      console.error('[LPR] requestPasswordReset:', e);
      return { ok: false, error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  /**
   * UEBERHOLT — abgeloest durch setzePasswort(). Kein Aufrufer mehr im Portal
   * (Stand 05.09.2026); passwort-neu.html ist die letzte Seite gewesen.
   *
   * Grund der Abloesung: Diese Funktion setzt zwar das Passwort, schreibt aber
   * das Kennzeichen passwort_gesetzt_am NICHT mit. Wer nur ueber sie zu einem
   * Passwort kaeme, bekaeme im Portal dauerhaft "Passwort festlegen" statt
   * "Passwort ändern" angeboten.
   *
   * Bleibt trotzdem stehen: sie ist ueber window.LPR exportiert und damit
   * oeffentliche Flaeche. Fuer Neues bitte setzePasswort() verwenden.
   *
   * Neues Passwort setzen. Laeuft nur, wenn der Link aus der Mail eine gueltige
   * Recovery-Sitzung hergestellt hat — sonst gibt updateUser einen Fehler.
   */
  async function setNewPassword(password) {
    if (!password || password.length < 8) {
      return { ok: false, error: 'Passwort muss mindestens 8 Zeichen lang sein.' };
    }
    try {
      const { error } = await (await sb()).auth.updateUser({ password });
      if (error) {
        return { ok: false, error: 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte fordern Sie einen neuen an.' };
      }
      return { ok: true };
    } catch (e) {
      console.error('[LPR] setNewPassword:', e);
      return { ok: false, error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  /**
   * Hat dieses Konto ein Passwort, das jemand kennt?
   *
   * Die naheliegende Antwort — in auth.users nachsehen — funktioniert NICHT:
   * GoTrue fuellt encrypted_password auch bei Konten, die ueber
   * auth.admin.createUser() ohne Passwort entstanden sind. Am 05.09.2026 an
   * einem frisch angelegten Klinik-Konto gemessen, das sich nie angemeldet
   * hatte. Die Spalte ist fuer diese Frage blind.
   *
   * Deshalb fuehren wir das Kennzeichen selbst, im Benutzer-Metadatum. Es
   * steuert ausschliesslich die ANZEIGE. Es darf nie ueber einen Zugang
   * entscheiden — das Konto kann es selbst schreiben.
   */
  async function hatPasswort() {
    try {
      const { data, error } = await (await sb()).auth.getUser();
      if (error || !data || !data.user) {
        return { ok: false, error: 'Konto konnte nicht gelesen werden.' };
      }
      const meta = data.user.user_metadata || {};
      return { ok: true, hat: Boolean(meta.passwort_gesetzt_am) };
    } catch (e) {
      console.error('[LPR] hatPasswort:', e);
      return { ok: false, error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  /**
   * Setzt ein ERSTES Passwort — ohne Abfrage eines alten, weil es keins gibt.
   * Fuer den Wechsel eines vorhandenen Passworts bleibt der Weg in profil.html
   * unveraendert, samt Pruefung des alten.
   *
   * Im Fehlerfall kommt neben dem deutschen Satz ein `grund` zurueck:
   * 'schwach' | 'gleich' | 'sitzung' | 'sonstiges' | 'netz'. Aufrufer, die einen eigenen
   * Text zeigen wollen, koennen damit unterscheiden, statt die englische
   * Rohmeldung nach Stichworten zu durchsuchen — passwort-neu.html tut genau
   * das, siehe dort.
   *
   * Das bisherige Metadatum wird mitgegeben: updateUser({ data }) schreibt die
   * uebergebenen Schluessel, und handle_new_user liest aus demselben Objekt
   * full_name und role. Ein Verlust waere erst bei einem erneuten INSERT
   * spuerbar — und dann nicht mehr erklaerbar.
   */
  async function setzePasswort(neu) {
    if (!neu || neu.length < 8) {
      return { ok: false, grund: 'schwach', error: 'Passwort muss mindestens 8 Zeichen lang sein.' };
    }
    try {
      const client = await sb();
      /*
       * Der Fehler von getUser() wird ausdruecklich geprueft. Ohne das waere
       * `bisher` im Fehlerfall ein leeres Objekt, und updateUser({ data })
       * schriebe danach NUR passwort_gesetzt_am — full_name und role waeren
       * aus dem Metadatum verschwunden. Sichtbar wuerde das erst Monate
       * spaeter beim naechsten INSERT und waere dann nicht mehr erklaerbar.
       */
      const { data: vorher, error: vorherFehler } = await client.auth.getUser();
      if (vorherFehler || !vorher || !vorher.user) {
        console.error('[LPR] setzePasswort, getUser:', vorherFehler);
        return { ok: false, grund: 'sitzung', error: 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich neu an und versuchen Sie es noch einmal.' };
      }
      const bisher = vorher.user.user_metadata || {};
      const { error } = await client.auth.updateUser({
        password: neu,
        data: Object.assign({}, bisher, { passwort_gesetzt_am: new Date().toISOString() }),
      });
      if (error) {
        /*
         * GoTrue antwortet englisch. Das darf niemand zu sehen bekommen — aber
         * es gehoert ins Protokoll, sonst steht bei einer Fehlersuche nur der
         * deutsche Ersatzsatz da und die eigentliche Ursache ist verloren.
         */
        console.error('[LPR] setzePasswort:', error);
        const roh = error.message || '';
        /*
         * ZUERST der Gleichheitsfall. GoTrue antwortet auf ein Passwort, das
         * dem bisherigen entspricht, mit "New password should be different
         * from the old password." — darin steckt "password should be", und
         * die Schwach-Erkennung darunter wuerde sonst zuschlagen. Der Nutzer
         * bekaeme "waehlen Sie ein laengeres Passwort", verlaengerte es, und
         * das Problem bliebe.
         */
        if (error.code === 'same_password' || /different from the old/i.test(roh)) {
          return { ok: false, grund: 'gleich', error: 'Das neue Passwort muss sich vom bisherigen unterscheiden.' };
        }
        if (error.code === 'weak_password' || /password should be|at least|too weak|weak password/i.test(roh)) {
          return { ok: false, grund: 'schwach', error: 'Das Passwort ist zu kurz oder zu leicht zu erraten. Bitte wählen Sie ein längeres Passwort mit mindestens 8 Zeichen.' };
        }
        if (/session|jwt|token|not authenticated|logged in|auth/i.test(roh) || error.code === 'session_not_found') {
          return { ok: false, grund: 'sitzung', error: 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich neu an und versuchen Sie es noch einmal.' };
        }
        return { ok: false, grund: 'sonstiges', error: 'Das Passwort konnte nicht gesetzt werden. Bitte versuchen Sie es erneut.' };
      }
      return { ok: true };
    } catch (e) {
      console.error('[LPR] setzePasswort:', e);
      return { ok: false, grund: 'netz', error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  /**
   * Schickt einen Anmeldelink. shouldCreateUser bewusst false: Hier soll sich
   * niemand ein Konto erschleichen, das geht nur ueber die Registrierung.
   * Die Antwort verraet absichtlich nicht, ob es die Adresse gibt.
   */
  async function requestMagicLink(email) {
    email = (email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, error: 'Bitte gültige E-Mail eingeben.' };
    }
    try {
      const { error } = await (await sb()).auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: window.location.origin + '/login.html'
        }
      });
      if (error && (error.message || '').toLowerCase().includes('rate')) {
        return { ok: false, error: 'Zu viele Anfragen in kurzer Zeit. Bitte in ein paar Minuten erneut versuchen.' };
      }
      return { ok: true };
    } catch(e) {
      console.error('[LPR] requestMagicLink:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Zugangskontrolle nach erfolgreicher Authentifizierung — egal ob per Passwort
   * oder per Anmeldelink. Liest das Profil, weist gesperrte Zustaende ab und
   * setzt die Session. Bewusst EINE Stelle: zwei Kopien einer Zugangspruefung
   * laufen frueher oder spaeter auseinander.
   */
  async function pruefeUndSetzeSession(authUserId) {
    // Eigenes try/catch: Im Passwortweg liegt der Aufruf im try/catch von
    // loginWithPassword(), im Anmeldelink-Weg aber nicht — dort landete ein
    // Netzwerkfehler mitten in der Zugangskontrolle bisher nur in der Konsole,
    // die Nutzerin sah nichts. "Bewusst EINE Stelle" gilt auch fuer die
    // Fehlerbehandlung, nicht nur fuer die Regeln selbst.
    try {
      const { data: profile, error: profileError } = await (await sb())
        .from('profiles')
        .select('id, email, full_name, role, status, personalnummer, vereinsnummer')
        .eq('id', authUserId)
        .single();

      if (profileError || !profile) {
        await (await sb()).auth.signOut();
        return { ok: false, error: 'Profil konnte nicht geladen werden. Bitte wenden Sie sich an vorstand@lebenpflegenreisen.de.' };
      }

      if (profile.role !== 'board') {
        if (profile.status === 'pending') {
          // Seit 07.10.2026 (Onboarding): Ehrenamtliche duerfen im Onboarding
          // herein und landen auf onboarding.html. layout.js haelt sie dort.
          // Kliniken warten weiter auf die Freigabe.
          if (profile.role !== 'volunteer') {
            await (await sb()).auth.signOut();
            return { ok: false, error: 'Ihr Konto wurde noch nicht vom Vorstand freigeschaltet. Die Freischaltung erfolgt in der Regel innerhalb von 1–2 Werktagen.' };
          }
        }
        if (profile.status === 'rejected') {
          // Kliniken dürfen mit rejected-Status einloggen, damit sie ihre
          // Daten korrigieren und erneut zur Prüfung einreichen können.
          // (kliniken.html zeigt einen Reject-Banner + "Daten anpassen"-Knopf.)
          // Ehrenamtliche bleiben geblockt — für sie gibt es keinen Resubmit-Pfad.
          // profile.role kommt aus der DB als englisch ('clinic'), nicht aus dem
          // Frontend-Mapping ('klinik').
          if (profile.role !== 'clinic') {
            await (await sb()).auth.signOut();
            return { ok: false, error: 'Ihre Registrierung wurde nicht angenommen. Bitte wenden Sie sich an vorstand@lebenpflegenreisen.de.' };
          }
        }
        if (profile.status === 'suspended') {
          await (await sb()).auth.signOut();
          return { ok: false, error: 'Ihr Konto ist derzeit deaktiviert. Bitte wenden Sie sich an vorstand@lebenpflegenreisen.de.' };
        }
      }

      // Abweichung vom Plan: setSession() erwartet (profile, supabaseSession) und
      // loescht die Session sofort wieder, wenn supabaseSession fehlt (Bestand,
      // siehe oben) — der Plan rief setSession(user) mit einem selbst gebauten,
      // einzelnen Objekt auf, das haette hier sofort wieder ausgeloggt. Deshalb
      // wird die aktuelle Supabase-Session nachgeladen und wie im Passwortweg
      // an setSession() uebergeben.
      const { data: { session: sbSession } } = await (await sb()).auth.getSession();
      const session = setSession(profile, sbSession);
      // setSession() liefert null (und hat die Session bereits geloescht), wenn
      // sbSession fehlt. Ohne diese Pruefung meldete pruefeUndSetzeSession hier
      // faelschlich Erfolg, obwohl der Nutzer gerade wieder ausgeloggt wurde —
      // ein stiller kaputter Login, den der Aufrufer nicht bemerkt.
      if (!session) {
        await (await sb()).auth.signOut();
        return { ok: false, error: 'Anmeldung konnte nicht abgeschlossen werden. Bitte erneut versuchen.' };
      }
      return { ok: true, user: { email: profile.email, name: profile.full_name, role: ROLE_BE_TO_FE[profile.role] }, session };
    } catch(e) {
      console.error('[LPR] pruefeUndSetzeSession failed:', e);
      return { ok: false, error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  async function loginWithPassword({ email, password }) {
    email = (email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Bitte gültige E-Mail eingeben.' };

    try {
      const { data: authData, error: authError } = await (await sb()).auth.signInWithPassword({ email, password });
      if (authError) {
        if (authError.message && authError.message.toLowerCase().includes('email not confirmed')) {
          return { ok: false, error: 'Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse über den Link, den wir Ihnen geschickt haben.' };
        }
        return { ok: false, error: 'E-Mail oder Passwort falsch.' };
      }

      return await pruefeUndSetzeSession(authData.user.id);
    } catch(e) {
      console.error('[LPR] login failed:', e);
      return { ok: false, error: 'Netzwerkfehler. Bitte erneut versuchen.' };
    }
  }

  function requireRole(role, redirectTo) {
    const s = getSession();
    if (!s || s.role !== role) {
      if (redirectTo) window.location.href = redirectTo;
      return false;
    }
    return true;
  }

  async function listUsersByStatus(status) {
    try {
      let query = (await sb())
        .from('profiles')
        .select('id, email, full_name, role, status, personalnummer, vereinsnummer, phone, created_at, approved_at, approved_by, rejected_at, rejected_reason, masern_status, masern_geprueft_am, masern_geprueft_von')
        .order('created_at', { ascending: true });
      if (status) query = query.eq('status', status);
      const { data, error } = await query;
      if (error) { console.error('[LPR] listUsersByStatus:', error); return []; }
      return (data || []).map(p => ({
        email: p.email, name: p.full_name, role: ROLE_BE_TO_FE[p.role] || p.role,
        status: p.status, personalnummer: p.personalnummer, vereinsnummer: p.vereinsnummer, phone: p.phone,
        registeredAt: p.created_at, approvedAt: p.approved_at, approvedBy: p.approved_by,
        rejectedAt: p.rejected_at, rejectedReason: p.rejected_reason, _id: p.id,
        masernStatus: p.masern_status || 'offen',
        masernGeprueftAm: p.masern_geprueft_am, masernGeprueftVon: p.masern_geprueft_von
      }));
    } catch(e) { console.error('[LPR] listUsersByStatus failed:', e); return []; }
  }

  async function approveUser(email) {
    email = (email || '').trim().toLowerCase();
    try {
      const { data: target, error: findErr } = await (await sb())
        .from('profiles').select('id, status').eq('email', email).single();
      if (findErr || !target) return { ok: false, error: 'Benutzer nicht gefunden.' };
      if (target.status === 'approved') return { ok: false, error: 'Benutzer ist bereits freigeschaltet.' };
      const session = getSession();
      const approvedBy = session ? session.id : null;
      const { data, error } = await (await sb())
        .from('profiles')
        .update({ status: 'approved', approved_by: approvedBy, rejected_reason: null, rejected_at: null })
        .eq('id', target.id)
        .select('id, email, full_name, role, status, personalnummer')
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, user: { email: data.email, name: data.full_name, role: ROLE_BE_TO_FE[data.role], status: data.status, personalnummer: data.personalnummer } };
    } catch(e) { console.error('[LPR] approveUser:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function rejectUser(email, reason) {
    email = (email || '').trim().toLowerCase();
    try {
      const { data: target, error: findErr } = await (await sb())
        .from('profiles').select('id').eq('email', email).single();
      if (findErr || !target) return { ok: false, error: 'Benutzer nicht gefunden.' };
      const { data, error } = await (await sb())
        .from('profiles')
        .update({ status: 'rejected', rejected_reason: reason || null, rejected_at: new Date().toISOString() })
        .eq('id', target.id)
        .select('id, email, full_name, status, rejected_reason')
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, user: { email: data.email, name: data.full_name, status: data.status, rejectedReason: data.rejected_reason } };
    } catch(e) { console.error('[LPR] rejectUser:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Abgelehnte Registrierung zurueck ins Onboarding (Vorstand).
   *
   * Gegenstueck zu rejectUser: status wieder 'pending', Grund und Zeitpunkt
   * der Ablehnung leer. Danach steht die Person wieder auf der
   * Onboarding-Seite (onboarding_uebersicht liest status = 'pending').
   *
   * Der Spaltenschutz auf profiles setzt eine Statusaenderung STILL zurueck,
   * wenn der Aufrufer kein Vorstand ist — ohne Fehler. Deshalb wird der Status
   * zurueckgelesen und nur 'pending' gilt als Erfolg.
   */
  async function zurueckInsOnboarding(userId) {
    if (!userId) return { ok: false, error: 'Keine Person angegeben.' };
    try {
      const client = await sb();
      const { error } = await client
        .from('profiles')
        .update({ status: 'pending', rejected_reason: null, rejected_at: null })
        .eq('id', userId);
      if (error) return { ok: false, error: error.message };
      const { data, error: leseErr } = await client
        .from('profiles').select('id, email, full_name, status').eq('id', userId).maybeSingle();
      if (leseErr) return { ok: false, error: leseErr.message };
      if (!data) return { ok: false, error: 'Benutzer nicht gefunden.' };
      if (data.status !== 'pending') {
        return { ok: false, error: 'Der Status wurde nicht geändert (nur der Vorstand darf das).' };
      }
      return { ok: true, user: { email: data.email, name: data.full_name, status: data.status } };
    } catch(e) { console.error('[LPR] zurueckInsOnboarding:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Wartende oder abgelehnte Registrierung endgueltig loeschen.
   *
   * Laeuft ueber die RPC registrierung_loeschen, weil an einer Registrierung
   * ein Konto in auth.users haengt: Wuerde nur die profiles-Zeile verschwinden,
   * bliebe das Konto zurueck und die Person liefe beim Anmelden in "Profil
   * konnte nicht geladen werden". An auth.users kommt der Browser mit dem
   * oeffentlichen Schluessel ohnehin nicht heran.
   *
   * Die Grenze auf pending/rejected sitzt in der Datenbank, nicht hier — eine
   * Pruefung im Browser waere eine Bitte, keine Regel.
   */
  async function deleteRegistration(email) {
    email = (email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'Keine Adresse angegeben.' };
    try {
      const { data, error } = await (await sb())
        .rpc('registrierung_loeschen', { p_email: email });
      if (error) return { ok: false, error: error.message };
      return { ok: true, name: data && data.name, status: data && data.status };
    } catch(e) {
      console.error('[LPR] deleteRegistration:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Kunden (Vorstand) ─────────────────────────────────────────────────────

  /** Alle Kunden, aktive zuerst, dann alphabetisch. */
  async function listKunden(nurAktive) {
    try {
      let q = (await sb())
        .from('kunden')
        .select('id, name, strasse, plz, ort, bezirk, telefon, email, hinweise, aktiv, familie_link_gueltig_bis, familie_link_erstellt_am, familie_ansprechperson, familie_passwort_gesetzt_am, familie_fehlversuche')
        .order('aktiv', { ascending: false })
        .order('name');
      if (nurAktive) q = q.eq('aktiv', true);
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, kunden: [] };
      return { ok: true, kunden: data || [] };
    } catch(e) {
      console.error('[LPR] listKunden:', e);
      return { ok: false, error: 'Netzwerkfehler.', kunden: [] };
    }
  }

  // ── Familienzugang zum Einsatzbericht (Migration CM, 27.11.2026) ─────────
  //
  // Der Schluessel wird nur als Hash gespeichert und von kunde_familienlink_neu
  // genau EINMAL zurueckgegeben. Er steht im Fragment der Adresse
  // (familie.html#k=…), damit er nie an einen Server, in Logs oder als
  // Referrer geht. Was die Familie sieht, filtert familie_bericht in der
  // Datenbank (keine Gesundheitsgruende, kein Freitext) — nicht diese Datei.

  /** Vorstand: neuen Familienlink erzeugen. Gibt die fertige Adresse zurueck. */
  async function kundeFamilienlinkNeu(kundeId, ansprechperson, tage) {
    const wer = String(ansprechperson || '').trim();
    if (wer.length < 2) return { ok: false, error: 'Bitte angeben, wer gebucht hat.' };
    try {
      const { data, error } = await (await sb()).rpc('kunde_familienlink_neu', {
        p_kunde: kundeId, p_ansprechperson: wer, p_tage: tage || 90
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, link: location.origin + '/familie.html#k=' + data };
    } catch (e) {
      console.error('[LPR] kundeFamilienlinkNeu:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Vorstand: Familienlink sofort ungueltig machen. */
  async function kundeFamilienlinkSperren(kundeId) {
    try {
      const { error } = await (await sb()).rpc('kunde_familienlink_sperren', { p_kunde: kundeId });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (e) {
      console.error('[LPR] kundeFamilienlinkSperren:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Familie (ohne Portal-Login, Migration CS): Link-Schluessel + eigenes Passwort.
   * Liefert Bericht und Dienstplan; ohne/mit falschem Passwort nur den Grund
   * (passwort_festlegen, passwort, falsch, gesperrt, abgelaufen, ungueltig).
   */
  async function familieZugang(schluessel, passwort) {
    try {
      const { data, error } = await (await sb()).rpc('familie_zugang', {
        p_schluessel: schluessel, p_passwort: passwort || null
      });
      if (error) return { ok: false, grund: 'fehler' };
      return data && data.ok ? { ok: true, bericht: data }
        : { ok: false, grund: (data && data.grund) || 'ungueltig', name: data && data.name, rest: data && data.rest };
    } catch (e) {
      return { ok: false, grund: 'netz' };
    }
  }

  /** Familie: Passwort beim ersten Oeffnen selbst festlegen (Migration CS). */
  async function familiePasswortSetzen(schluessel, passwort) {
    try {
      const { data, error } = await (await sb()).rpc('familie_passwort_setzen', {
        p_schluessel: schluessel, p_passwort: passwort
      });
      if (error) return { ok: false, grund: 'fehler' };
      return data && data.ok ? { ok: true } : { ok: false, grund: (data && data.grund) || 'ungueltig' };
    } catch (e) {
      return { ok: false, grund: 'netz' };
    }
  }

  /**
   * Anlegen oder aendern. Ohne id wird angelegt, mit id geaendert.
   * Der Bezirk ist Pflicht — er ist die einzige Ortsangabe, die vor der
   * Zuteilung sichtbar wird.
   */
  async function saveKunde(k) {
    // Die Meldung nennt das Feld so, wie es im Formular beschriftet ist — nicht
    // den Spaltennamen. "Bitte bezirk ausfuellen." liest sich wie ein Fehler
    // der Software, nicht wie eine Bitte an den Menschen davor.
    const pflicht = [
      ['name',    'den Namen'],
      ['strasse', 'die Straße'],
      ['plz',     'die Postleitzahl'],
      ['bezirk',  'den Bezirk']
    ];
    for (const [feld, beschriftung] of pflicht) {
      if (!k || !String(k[feld] || '').trim()) {
        return { ok: false, error: 'Bitte ' + beschriftung + ' ausfüllen.' };
      }
    }
    if (!/^[0-9]{5}$/.test(String(k.plz).trim())) {
      return { ok: false, error: 'Die Postleitzahl braucht fünf Ziffern.' };
    }
    const satz = {
      name:     String(k.name).trim(),
      strasse:  String(k.strasse).trim(),
      plz:      String(k.plz).trim(),
      ort:      String(k.ort || 'Berlin').trim(),
      bezirk:   String(k.bezirk).trim(),
      telefon:  String(k.telefon || '').trim() || null,
      email:    String(k.email || '').trim() || null,
      hinweise: String(k.hinweise || '').trim() || null
    };
    try {
      const client = await sb();
      const { data, error } = k.id
        ? await client.from('kunden').update(satz).eq('id', k.id).select('id').single()
        : await client.from('kunden').insert(satz).select('id').single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data.id };
    } catch(e) {
      console.error('[LPR] saveKunde:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Kunden stilllegen statt loeschen — an ihm haengen Termine. */
  async function setKundeAktiv(id, aktiv) {
    try {
      const { error } = await (await sb())
        .from('kunden').update({ aktiv: !!aktiv }).eq('id', id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] setKundeAktiv:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Termine ───────────────────────────────────────────────────────────────

  /**
   * Termin beim Kunden anlegen und direkt zuteilen.
   *
   * Der Bezirk wird vom Kunden auf die Buchung kopiert: Eine Terminliste soll
   * ohne Leserecht auf kunden auskommen.
   */
  async function createTermin({ kunde_id, volunteer_id, datum, beginn, stunden, art, einsatzort, hinweis }) {
    if (!kunde_id || !volunteer_id || !datum || !beginn) {
      return { ok: false, error: 'Kunde, Person, Datum und Uhrzeit sind Pflicht.' };
    }
    const dauer = Number(stunden);
    if (!(dauer > 0) || dauer > 12) {
      return { ok: false, error: 'Die Dauer muss zwischen 0 und 12 Stunden liegen.' };
    }
    try {
      const client = await sb();
      const { data: kunde, error: kErr } = await client
        .from('kunden').select('bezirk, aktiv').eq('id', kunde_id).single();
      if (kErr || !kunde) return { ok: false, error: 'Kunde nicht gefunden.' };
      if (!kunde.aktiv)   return { ok: false, error: 'Dieser Kunde ist stillgelegt.' };

      // art 'sitzwache': Privatauftrag, dokumentiert wie ein Klinikdienst
      // (einsatz.html, Unterschrift der Pflegekraft vor Ort). Die Schicht ist
      // 'night', sobald der Dienst ueber Mitternacht laeuft — daran haengt,
      // dass er nach 0 Uhr sichtbar und startbar bleibt.
      const sitzwache = art === 'sitzwache';
      const zeile = {
        kunde_id:     kunde_id,
        volunteer_id: volunteer_id,
        date:         datum,
        shift:        'termin',
        beginn_zeit:  beginn,
        hours:          dauer,
        stunden_geplant: dauer,
        bezirk:         kunde.bezirk,
        status:         'planned'
      };
      if (sitzwache) {
        const [h, m] = String(beginn).split(':').map(Number);
        zeile.shift = (h * 60 + (m || 0) + dauer * 60 > 24 * 60) ? 'night' : dienstSchicht(beginn);
        zeile.station = (einsatzort || '').trim().slice(0, 120) || null;
        zeile.patient_notes = (hinweis || '').trim().slice(0, 500) || null;
      }
      const { data, error } = await client.from('bookings').insert(zeile).select('id').single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data.id };
    } catch(e) {
      console.error('[LPR] createTermin:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Termine fuer die Vorstandsansicht — wahlweise zu einem Kunden.
   *
   * Der Vorstand konnte Termine anlegen und danach nirgends sehen: Sie tauchten
   * nur in der Liste der zugeteilten Person auf. Wer etwas anlegt, muss
   * nachsehen koennen, ob es richtig angelegt ist.
   *
   * Die Namen der zugeteilten Personen kommen ueber eine zweite Abfrage statt
   * ueber einen Join: Der Fremdschluesselname muesste sonst geraten werden, und
   * ein falsch geratener Join laesst die ganze Liste scheitern statt nur die
   * Namen fehlen.
   */
  async function listTermine(kundeId) {
    try {
      const client = await sb();
      let q = client
        .from('bookings')
        .select('id, kunde_id, volunteer_id, date, shift, beginn_zeit, hours, stunden_geplant, status, station')
        .not('kunde_id', 'is', null)
        .order('date', { ascending: false })
        .order('beginn_zeit', { ascending: false });
      if (kundeId) q = q.eq('kunde_id', kundeId);

      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, termine: [] };
      const termine = data || [];
      if (!termine.length) return { ok: true, termine: [] };

      const ids = [...new Set(termine.map(t => t.volunteer_id).filter(Boolean))];
      const namen = {};
      if (ids.length) {
        const { data: p } = await client
          .from('profiles').select('id, full_name').in('id', ids);
        (p || []).forEach(x => { namen[x.id] = x.full_name; });
      }
      termine.forEach(t => { t.person = namen[t.volunteer_id] || '(unbekannt)'; });
      return { ok: true, termine };
    } catch(e) {
      console.error('[LPR] listTermine:', e);
      return { ok: false, error: 'Netzwerkfehler.', termine: [] };
    }
  }

  /**
   * Termin absagen. Kein Loeschen: Eine abgesagte Zuteilung ist eine
   * Information — die Person hat den Abend womoeglich schon freigehalten.
   */
  async function cancelTermin(bookingId) {
    try {
      const { error } = await (await sb())
        .from('bookings').update({ status: 'cancelled' }).eq('id', bookingId);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] cancelTermin:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Abschluss durch die Mitwirkende. Niemand unterschreibt — in einer
   * Privatwohnung gibt es keine Station, die gegenzeichnet.
   *
   * LAEUFT UEBER EINE FUNKTION, NICHT UEBER EIN UPDATE. Die Policy
   * bookings_update_own_volunteer erlaubt als Zielstatus nur 'planned' und
   * 'cancelled' — ein direktes update auf 'confirmed' prallt ab. Das ist
   * Absicht: Eine Sitzwache soll ihren Dienst nicht selbst abschliessen
   * koennen, dort ist die Unterschrift der Station der Nachweis. Die Policy
   * dafuer aufzuweiten haette genau diesen Schutz ausgehebelt. Die Funktion
   * termin_abschliessen gilt deshalb nur fuer shift = 'termin' und prueft die
   * Eigentuemerschaft dort, wo sie sich nicht umgehen laesst.
   *
   * Geaendert wird nur `hours` (die geleistete Dauer). `stunden_geplant` bleibt
   * unangetastet — sonst waere spaeter nicht mehr erkennbar, was vereinbart und
   * was geworden ist. Etappe 2 braucht beides.
   */
  async function finishTermin(bookingId, tatsaechlicheStunden) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const stunden = Number(tatsaechlicheStunden);
    try {
      const { data, error } = await (await sb()).rpc('termin_abschliessen', {
        p_booking: bookingId,
        p_stunden: (stunden > 0 && stunden <= 12) ? stunden : null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, geplant: data && data.geplant };
    } catch(e) {
      console.error('[LPR] finishTermin:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function getMyCompliance() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', records: [] };
    try {
      const { data, error } = await (await sb())
        .from('compliance_records')
        .select('id, document_type, status, submitted_at, approved_at, valid_until, filename_reference')
        .eq('user_id', s.id);
      if (error) return { ok: false, error: error.message, records: [] };
      return { ok: true, records: data || [] };
    } catch(e) { console.error('[LPR] getMyCompliance:', e); return { ok: false, error: 'Netzwerkfehler.', records: [] }; }
  }

  async function getComplianceForUser(userId) {
    try {
      const { data, error } = await (await sb())
        .from('compliance_records')
        .select('id, document_type, status, submitted_at, approved_at, approved_by, valid_until, filename_reference')
        .eq('user_id', userId);
      if (error) return { ok: false, error: error.message, records: [] };
      return { ok: true, records: data || [] };
    } catch(e) { console.error('[LPR] getComplianceForUser:', e); return { ok: false, error: 'Netzwerkfehler.', records: [] }; }
  }

  /**
   * Compliance-Eintrag setzen — legt ihn an, wenn es ihn noch nicht gibt.
   *
   * WARUM UPSERT UND NICHT NUR UPDATE. Die Zeilen in compliance_records
   * entstehen beim Anlegen eines Profils, und zwar die fuenf Pflichtunterlagen.
   * Die BZR-Abfrage kam am 09.09.2026 als sechste, OPTIONALE Unterlage dazu —
   * fuer sie existierte deshalb bei keinem einzigen der 34 Mitwirkenden eine
   * Zeile. Ein update ... eq('id', '') trifft nichts, und die Oberflaeche
   * meldete das beim Ablaufdatum nicht einmal. Genau so ist die Funktion am
   * 11.09.2026 als "speichert nicht" aufgefallen.
   *
   * Jede kuenftige optionale Unterlage haette dieselbe Wand getroffen. Deshalb
   * darf diese Funktion die Zeile anlegen, statt sie vorauszusetzen.
   *
   * ZIEL ist entweder eine recordId (wie bisher, unveraendert guelig) oder
   * { userId, documentType } — dann wird ueber (user_id, document_type)
   * aufgeloest.
   */
  async function setComplianceStatus(ziel, updates) {
    try {
      const session = getSession();

      // Rueckwaertskompatibel: ein String ist weiterhin eine recordId.
      const z = (typeof ziel === 'string' || ziel == null) ? { recordId: ziel } : ziel;
      const recordId = z.recordId || null;
      const userId = z.userId || null;
      const documentType = z.documentType || null;

      if (!recordId && !(userId && documentType)) {
        return { ok: false, error: 'Kein Datensatz benannt (weder id noch Person und Unterlage).' };
      }

      const patch = {};
      if (updates.status) patch.status = updates.status;
      if (updates.valid_until !== undefined) patch.valid_until = updates.valid_until;
      if (updates.filename_reference !== undefined) patch.filename_reference = updates.filename_reference;
      if (updates.status === 'submitted' && !patch.submitted_at) patch.submitted_at = new Date().toISOString();
      if (updates.status === 'approved') {
        patch.approved_at = new Date().toISOString();
        patch.approved_by = session ? session.id : null;
      }

      const client = await sb();

      if (recordId) {
        const { data, error } = await client
          .from('compliance_records').update(patch).eq('id', recordId).select().single();
        if (error) return { ok: false, error: error.message };
        return { ok: true, record: data };
      }

      // ── Ohne recordId: erst treffen, dann anlegen ──────────────────────
      //
      // BEWUSST KEIN upsert. Ein upsert schreibt alle mitgegebenen Spalten,
      // und beim Anlegen muss `status` dabei sein (die Spalte ist gesetzt,
      // nicht leer). Traefe dieser Aufruf dann doch eine vorhandene Zeile —
      // etwa weil die Seite veraltet ist und die recordId fehlt —, wuerde ein
      // 'approved' still auf 'missing' zurueckfallen. Eine Freigabe, die beim
      // Speichern eines Datums verschwindet, ist schlimmer als der Fehler,
      // den wir hier beheben.
      //
      // Deshalb zwei Schritte: update ueber (user_id, document_type), und nur
      // wenn das nichts trifft, ein insert.
      const treffer = await client
        .from('compliance_records')
        .update(patch)
        .eq('user_id', userId)
        .eq('document_type', documentType)
        .select();
      if (treffer.error) return { ok: false, error: treffer.error.message };
      if (treffer.data && treffer.data.length) return { ok: true, record: treffer.data[0] };

      // Wirklich neu. `status` nur hier vorbelegen, nie beim Aktualisieren.
      const neu = { user_id: userId, document_type: documentType, status: 'missing', ...patch };
      const { data, error } = await client
        .from('compliance_records').insert(neu).select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, record: data, angelegt: true };
    } catch(e) { console.error('[LPR] setComplianceStatus:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Prueft die fuenf Compliance-Dokumente UND den Masernnachweis.
   *
   * Der Masernnachweis steht nicht in compliance_records, sondern als Spalte
   * an profiles — er ist keine Unterlage, die jemand einreicht und die
   * ablaeuft, sondern das Ergebnis einer einmaligen Sichtpruefung durch den
   * Vorstand (§ 20 Abs. 9 IfSG). Er wird hier trotzdem mitgeprueft, damit es
   * genau EIN Tor gibt: Wer diese Funktion aufruft, hat beides geprueft.
   *
   * ZUSCHNITT, von Eric am 19.09.2026 entschieden: Die Sperre gilt fuer ALLE
   * Taetigkeiten, auch Reisen und Termine bei Kunden zu Hause. Das ist
   * strenger als § 20 IfSG, der nur Einrichtungen nach § 23 Abs. 3
   * (Krankenhaeuser) erfasst — bewusst so gewollt.
   *
   * Der eigentliche Riegel ist der Trigger verlange_masernnachweis in der
   * Datenbank. Diese Pruefung sorgt nur fuer eine verstaendliche Meldung,
   * statt eine rohe Datenbankfehlermeldung zu zeigen.
   */
  async function isComplianceComplete(userId) {
    const id = userId || (getSession() && getSession().id);
    if (!id) return { ok: false, complete: false, missing: [] };
    try {
      const client = await sb();
      const [cmp, prof] = await Promise.all([
        client.from('compliance_records').select('document_type, status, valid_until').eq('user_id', id),
        client.from('profiles').select('masern_status').eq('id', id).single()
      ]);
      if (cmp.error) return { ok: false, complete: false, missing: [] };
      const data = cmp.data;
      // Regel steht in unterlagen-regel.js (FZ ODER gueltige BZR). Wird bei
      // Bedarf nachgeladen, damit nicht jede Seite das Skript einbinden muss.
      if (!global.UnterlagenRegel) await loadScript('unterlagen-regel.js?v20261105');
      const missing = global.UnterlagenRegel.fehlendeUnterlagen(data || []);

      // Ein Lesefehler darf hier NICHT als "Nachweis liegt vor" durchgehen.
      // Im Zweifel fehlt er — das ist die Richtung, in die ein Irrtum bei
      // einer gesetzlichen Nachweispflicht fallen muss.
      const masern = prof.error ? 'offen' : ((prof.data && prof.data.masern_status) || 'offen');
      if (masern === 'offen') missing.push('masernnachweis');

      return { ok: true, complete: missing.length === 0, missing, masernStatus: masern };
    } catch(e) { return { ok: false, complete: false, missing: [] }; }
  }

  function setTextSize(size) {
    document.body.classList.remove('text-l', 'text-xl');
    if (size) document.body.classList.add('text-' + size);
    document.querySelectorAll('.a11y-btn[data-size]').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.size === size ? 'true' : 'false');
    });
    try { localStorage.setItem(KEYS.textSize, size); } catch(e) {}
  }
  function toggleContrast() {
    const on = document.body.classList.toggle('contrast');
    const btn = document.getElementById('btn-contrast');
    if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    try { localStorage.setItem(KEYS.contrast, on ? '1' : '0'); } catch(e) {}
  }
  const _lsOrig = new WeakMap();
  function toggleLS(force) {
    const shouldOn = force !== undefined ? force : !document.body.classList.contains('ls');
    document.body.classList.toggle('ls', shouldOn);
    const btn = document.getElementById('btn-ls');
    if (btn) btn.setAttribute('aria-pressed', shouldOn ? 'true' : 'false');
    document.querySelectorAll('[data-ls]').forEach(el => {
      if (shouldOn) {
        if (!_lsOrig.has(el)) _lsOrig.set(el, el.innerHTML);
        el.innerHTML = el.getAttribute('data-ls');
      } else {
        if (_lsOrig.has(el)) el.innerHTML = _lsOrig.get(el);
      }
    });
    try { localStorage.setItem(KEYS.ls, shouldOn ? '1' : '0'); } catch(e) {}
  }
  function applyA11ySettings() {
    try {
      const size = localStorage.getItem(KEYS.textSize);
      if (size) setTextSize(size);
      if (localStorage.getItem(KEYS.contrast) === '1') {
        document.body.classList.add('contrast');
        const btn = document.getElementById('btn-contrast');
        if (btn) btn.setAttribute('aria-pressed', 'true');
      }
      if (localStorage.getItem(KEYS.ls) === '1') setTimeout(() => toggleLS(true), 50);
    } catch(e) {}
  }

  let toastTimer;
  function showToast(msg, type = 'ok') {
    let t = document.getElementById('lpr-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'lpr-toast';
      t.setAttribute('role', 'status');
      t.setAttribute('aria-live', 'polite');
      t.style.cssText = `position:fixed;bottom:24px;left:50%;transform:translateX(-50%) translateY(80px);background:#1E3127;color:#fff;padding:14px 22px;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.2);font-weight:600;font-size:14px;opacity:0;transition:all .25s;z-index:10000;max-width:calc(100vw - 32px);font-family:'Instrument Sans',sans-serif;`;
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.background = (type === 'warn') ? '#C85B30' : '#1E3127';
    t.style.opacity = '1';
    t.style.transform = 'translateX(-50%) translateY(0)';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      t.style.opacity = '0';
      t.style.transform = 'translateX(-50%) translateY(80px)';
    }, 4500);
  }

  function roleTarget(role) {
    if (role === 'klinik') return 'kliniken.html';
    if (role === 'admin')  return 'admin-cockpit.html';
    const s = getSession();
    if (s && s.status === 'pending') return 'onboarding.html';
    return 'mein-bereich.html';
  }

  // ───────────────────────────────────────────────────────
  // Block C — APIs für Reisen, Verfügbarkeit, Buchungen, Abrechnung
  // ───────────────────────────────────────────────────────

  // --- Tarife ---
  let _ratesCache = null;
  async function getRates(force) {
    if (_ratesCache && !force) return _ratesCache;
    try {
      const { data, error } = await (await sb())
        .from('compensation_rates')
        .select('rate_key, amount, unit, description, effective_from')
        .order('effective_from', { ascending: false });
      if (error || !data) return {};
      // Letzte (aktuelle) Rate pro Key behalten
      const latest = {};
      for (const r of data) {
        if (!latest[r.rate_key]) latest[r.rate_key] = r;
      }
      _ratesCache = latest;
      return latest;
    } catch(e) { console.error('[LPR] getRates:', e); return {}; }
  }
  async function getRate(key) {
    const all = await getRates();
    return all[key] || null;
  }

  // ── Reise-Besetzung: Tages- und Halbtagsregel ──
  // Ein Reisetag gilt erst als besetzt, wenn Vormittag UND Nachmittag von einer
  // bestaetigten Anmeldung abgedeckt sind. Die Regel stand frueher nur in
  // admin-reisen.html; seit der Jahreskalender dieselbe Zahl anzeigt, lebt sie
  // hier, damit beide Seiten nicht auseinanderlaufen koennen.
  // Alles hier sind reine Funktionen: kein Netzzugriff, kein Zustand.

  // Alle Tage einer Reise als 'YYYY-MM-DD'. Unplausible Zeitraeume (Ende vor
  // Start) liefern den Starttag, damit die Oberflaeche nicht leer bleibt.
  function enumTripDays(start, end) {
    if (!start) return [];
    const out = [];
    const sd = new Date(start + 'T00:00:00Z');
    const ed = new Date((end || start) + 'T00:00:00Z');
    if (isNaN(sd) || isNaN(ed) || ed < sd) return [start];
    for (let d = new Date(sd); d <= ed; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0,10));
    return out;
  }

  // '2026-08-15' -> 'Sa 15.08.'
  function formatTripDay(iso) {
    const d = new Date(iso + 'T00:00:00Z');
    const wd = ['So','Mo','Di','Mi','Do','Fr','Sa'][d.getUTCDay()];
    return wd + ' ' + String(d.getUTCDate()).padStart(2,'0') + '.' + String(d.getUTCMonth()+1).padStart(2,'0') + '.';
  }

  // Ohne eigene Tageseintraege gilt eine Anmeldung fuer die ganze Reise.
  function signupEffectiveDays(s, allDays) {
    return (s.days && s.days.length) ? s.days : allDays;
  }

  // Tageshaelfte einer Anmeldung: 'full' | 'am' (Vormittag) | 'pm' (Nachmittag).
  function signupEffectiveHalf(s, day) {
    return (s.dayHalves && s.dayHalves[day]) || 'full';
  }

  function signupCoversHalf(s, day, half) {
    const h = signupEffectiveHalf(s, day);
    return h === 'full' || h === half;
  }

  // Offene Haelften eines Tages, z. B. ['pm'] oder ['am','pm'].
  function tripDayGaps(signups, trip, day) {
    const allDays = enumTripDays(trip.start_date, trip.end_date);
    const onDay = s => signupEffectiveDays(s, allDays).indexOf(day) !== -1;
    const conf = (signups || []).filter(s => s.status === 'confirmed' && onDay(s));
    return ['am', 'pm'].filter(h => !conf.some(s => signupCoversHalf(s, day, h)));
  }

  // { total, uncovered } ueber die ganze Reise.
  function tripCoverage(signups, trip) {
    const allDays = enumTripDays(trip.start_date, trip.end_date);
    let uncovered = 0;
    allDays.forEach(day => { if (tripDayGaps(signups, trip, day).length) uncovered++; });
    return { total: allDays.length, uncovered: uncovered };
  }

  // --- Reisen (trips) ---

  /**
   * Vorstand: Listet ALLE Reisen, unabhängig vom Status (auch 'draft').
   */
  async function listAllTripsAdmin() {
    try {
      const { data, error } = await (await sb())
        .from('trips')
        .select('id, title, location, start_date, end_date, partner, description, max_spots, status, rate_override_per_day, created_at, anreise_vergleich_cents, anreise_vergleich_notiz')
        .order('start_date', { ascending: false });
      if (error) return { ok: false, error: error.message, trips: [] };
      return { ok: true, trips: data || [] };
    } catch(e) { console.error('[LPR] listAllTripsAdmin:', e); return { ok: false, error: 'Netzwerkfehler.', trips: [] }; }
  }
  
  async function createTrip(payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Keine Daten übergeben.' };
    const title = (payload.title || '').trim();
    const location = (payload.location || '').trim();
    const start_date = payload.start_date;
    const end_date = payload.end_date;
    const max_spots = parseInt(payload.max_spots, 10);
    if (!title) return { ok: false, error: 'Titel fehlt.' };
    if (!location) return { ok: false, error: 'Ort fehlt.' };
    if (!start_date || !/^\d{4}-\d{2}-\d{2}$/.test(start_date)) return { ok: false, error: 'Startdatum ungültig.' };
    if (!end_date || !/^\d{4}-\d{2}-\d{2}$/.test(end_date)) return { ok: false, error: 'Enddatum ungültig.' };
    if (end_date < start_date) return { ok: false, error: 'Enddatum darf nicht vor Startdatum liegen.' };
    if (!Number.isFinite(max_spots) || max_spots < 1) return { ok: false, error: 'Anzahl Begleiter:innen muss mindestens 1 sein.' };
    const vergleichspreis = parseVergleichspreisCents(payload.anreise_vergleich_eur);
    if (!vergleichspreis.ok) return { ok: false, error: vergleichspreis.error };
    const insertData = {
      title, location, start_date, end_date, max_spots,
      status: payload.status || 'open',
      partner: (payload.partner || '').trim() || null,
      description: (payload.description || '').trim() || null,
      description_ls: (payload.description_ls || '').trim() || null,
      rate_override_per_day: payload.rate_override_per_day != null && payload.rate_override_per_day !== '' ? Number(payload.rate_override_per_day) : null,
      anreise_vergleich_cents: vergleichspreis.cents,
      anreise_vergleich_notiz: (payload.anreise_vergleich_notiz || '').trim() || null,
      created_by: s.id
    };
    try {
      const { data, error } = await (await sb()).from('trips').insert(insertData).select().single();
      if (error) return { ok: false, error: 'Anlegen fehlgeschlagen: ' + error.message };
      return { ok: true, trip: data };
    } catch(e) { console.error('[LPR] createTrip:', e); return { ok: false, error: 'Netzwerkfehler beim Anlegen.' }; }
  }
  
  async function updateTrip(tripId, patch) {
    if (!tripId) return { ok: false, error: 'tripId fehlt.' };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'Kein Patch übergeben.' };
    const allowedKeys = ['title','location','start_date','end_date','partner','description','description_ls','max_spots','status','rate_override_per_day','anreise_vergleich_eur','anreise_vergleich_notiz'];
    const filtered = {};
    for (const k of allowedKeys) { if (k in patch) filtered[k] = patch[k]; }
    if (Object.keys(filtered).length === 0) return { ok: false, error: 'Nichts zu aktualisieren.' };
    if ('max_spots' in filtered) {
      const n = parseInt(filtered.max_spots, 10);
      if (!Number.isFinite(n) || n < 1) return { ok: false, error: 'max_spots ungültig.' };
      filtered.max_spots = n;
    }
    if ('start_date' in filtered && filtered.start_date && !/^\d{4}-\d{2}-\d{2}$/.test(filtered.start_date)) return { ok: false, error: 'start_date ungültig.' };
    if ('end_date' in filtered && filtered.end_date && !/^\d{4}-\d{2}-\d{2}$/.test(filtered.end_date)) return { ok: false, error: 'end_date ungültig.' };
    if ('status' in filtered && !['draft','open','closed','completed','cancelled'].includes(filtered.status)) return { ok: false, error: 'status ungültig.' };
    
    // Normalisiere optionale Strings/Numbers: leere Strings -> null
    for (const k of ['partner','description','description_ls','anreise_vergleich_notiz']) {
      if (k in filtered) {
        const v = (filtered[k] || '').trim();
        filtered[k] = v || null;
      }
    }
    if ('rate_override_per_day' in filtered) {
      const v = filtered.rate_override_per_day;
      if (v === '' || v == null) {
        filtered.rate_override_per_day = null;
      } else {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'rate_override_per_day ungueltig.' };
        filtered.rate_override_per_day = n;
      }
    }
    // anreise_vergleich_eur ist kein DB-Feld, sondern die rohe Formular-Eingabe
    // in Euro; parseVergleichspreisCents() ist die EINE Stelle, die daraus Cent
    // fuer die Spalte anreise_vergleich_cents macht (siehe dort: leer -> null,
    // nicht 0).
    if ('anreise_vergleich_eur' in filtered) {
      const vergleichspreis = parseVergleichspreisCents(filtered.anreise_vergleich_eur);
      if (!vergleichspreis.ok) return { ok: false, error: vergleichspreis.error };
      delete filtered.anreise_vergleich_eur;
      filtered.anreise_vergleich_cents = vergleichspreis.cents;
    }
    try {
      const { data, error } = await (await sb()).from('trips').update(filtered).eq('id', tripId).select().single();
      if (error) return { ok: false, error: 'Aktualisieren fehlgeschlagen: ' + error.message };
      return { ok: true, trip: data };
    } catch(e) { console.error('[LPR] updateTrip:', e); return { ok: false, error: 'Netzwerkfehler beim Aktualisieren.' }; }
  }
  
  async function deleteTrip(tripId) {
    if (!tripId) return { ok: false, error: 'tripId fehlt.' };
    try {
      const sRes = await getTripSignups(tripId);
      const active = (sRes.signups || []).filter(x => x.status !== 'cancelled');
      if (active.length > 0) {
        return { ok: false, error: `Reise hat ${active.length} aktive Anmeldung(en). Bitte stattdessen den Status auf "Abgesagt" setzen.` };
      }
      const { error } = await (await sb()).from('trips').delete().eq('id', tripId);
      if (error) return { ok: false, error: 'Löschen fehlgeschlagen: ' + error.message };
      return { ok: true };
    } catch(e) { console.error('[LPR] deleteTrip:', e); return { ok: false, error: 'Netzwerkfehler beim Löschen.' }; }
  }
  
  async function listTrips(filter) {
    try {
      let q = (await sb())
        .from('trips')
        .select('id, title, location, start_date, end_date, partner, description, description_ls, max_spots, status, rate_override_per_day')
        .order('start_date', { ascending: true });
      if (filter && filter.status) q = q.eq('status', filter.status);
      else q = q.in('status', ['open','closed','completed']);
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, trips: [] };
      return { ok: true, trips: data || [] };
    } catch(e) { console.error('[LPR] listTrips:', e); return { ok: false, error: 'Netzwerkfehler.', trips: [] }; }
  }
  async function getTrip(tripId) {
    try {
      const { data, error } = await (await sb())
        .from('trips')
        .select('id, title, location, start_date, end_date, partner, description, description_ls, max_spots, status, rate_override_per_day')
        .eq('id', tripId)
        .single();
      if (error) return { ok: false, error: error.message, trip: null };
      return { ok: true, trip: data };
    } catch(e) { console.error('[LPR] getTrip:', e); return { ok: false, error: 'Netzwerkfehler.', trip: null }; }
  }
  async function getTripSignups(tripId) {
    try {
      const { data, error } = await (await sb())
        .from('trip_signups')
        .select('id, user_id, position, status, signed_at, note')
        .eq('trip_id', tripId)
        .order('position', { ascending: true });
      if (error) return { ok: false, error: error.message, signups: [] };
      return { ok: true, signups: data || [] };
    } catch(e) { console.error('[LPR] getTripSignups:', e); return { ok: false, error: 'Netzwerkfehler.', signups: [] }; }
  }
  // Vorstand: alle Reise-Anmeldungen inkl. Namen (fuer admin-reisen.html)
  async function getAllTripSignupsAdmin() {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur fuer den Vorstand.', signups: [] };
    }
    try {
      const client = await sb();
      const { data: signups, error: e1 } = await client
        .from('trip_signups')
        .select('id, trip_id, user_id, position, status, signed_at, note')
        .order('trip_id', { ascending: true })
        .order('position', { ascending: true });
      if (e1) return { ok: false, error: e1.message, signups: [] };
      const rows = signups || [];
      const ids = [...new Set(rows.map(r => r.user_id).filter(Boolean))];
      const nameById = {};
      if (ids.length) {
        const { data: profs, error: e2 } = await client
          .from('profiles')
          .select('id, full_name, email, vereinsnummer')
          .in('id', ids);
        if (e2) return { ok: false, error: e2.message, signups: [] };
        (profs || []).forEach(p => { nameById[p.id] = p; });
      }
      // Tage je Anmeldung laden (Teil-Reisen) inkl. Tageshälfte
      const daysBySignup = {};
      const halvesBySignup = {};
      const signupIds = rows.map(r => r.id);
      if (signupIds.length) {
        const { data: dayRows, error: e3 } = await selectDayRows(
          cols => client
            .from('trip_signup_days')
            .select(cols)
            .in('signup_id', signupIds)
            .order('day', { ascending: true }),
          'signup_id, day, half', 'signup_id, day');
        if (!e3) {
          (dayRows || []).forEach(d => {
            (daysBySignup[d.signup_id] = daysBySignup[d.signup_id] || []).push(d.day);
            (halvesBySignup[d.signup_id] = halvesBySignup[d.signup_id] || {})[d.day] = d.half || 'full';
          });
        } else {
          console.warn('[LPR] getAllTripSignupsAdmin days:', e3.message);
        }
      }
      const enriched = rows.map(r => {
        const p = nameById[r.user_id] || {};
        return Object.assign({}, r, {
          full_name: p.full_name || null,
          email: p.email || null,
          vereinsnummer: p.vereinsnummer || null,
          days: daysBySignup[r.id] || [],
          dayHalves: halvesBySignup[r.id] || {}
        });
      });
      return { ok: true, signups: enriched };
    } catch(e) {
      console.error('[LPR] getAllTripSignupsAdmin:', e);
      return { ok: false, error: 'Netzwerkfehler.', signups: [] };
    }
  }
  /**
   * Vorstand: Pauschalen-Übersicht (Übungsleiterpauschale § 3 Nr. 26 EStG)
   * je Mitglied für ein Kalenderjahr. Nutzt die SECURITY-DEFINER-RPC
   * admin_pauschale_overview in Supabase (RLS auf claims erlaubt sonst nur
   * eigene Zeilen). Liefert je user_id:
   *  - claimed  = Summe genehmigt/ausgezahlt (approved, paid)
   *  - pending  = Summe eingereicht (submitted)
   *  - claimed_signup_ids = trip_signup_ids mit bereits vorhandenem Antrag
   */
  async function getPauschaleOverviewAdmin(year) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur fuer den Vorstand.', rows: [] };
    }
    try {
      const client = await sb();
      const { data, error } = await client.rpc('admin_pauschale_overview', { p_year: year });
      if (error) return { ok: false, error: error.message, rows: [] };
      return { ok: true, rows: data || [] };
    } catch(e) {
      console.error('[LPR] getPauschaleOverviewAdmin:', e);
      return { ok: false, error: 'Netzwerkfehler.', rows: [] };
    }
  }
  async function getMySignup(tripId) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', signup: null };
    try {
      const { data, error } = await (await sb())
        .from('trip_signups')
        .select('id, position, status, signed_at, note')
        .eq('trip_id', tripId)
        .eq('user_id', s.id)
        .maybeSingle();
      if (error) return { ok: false, error: error.message, signup: null };
      return { ok: true, signup: data };
    } catch(e) { console.error('[LPR] getMySignup:', e); return { ok: false, error: 'Netzwerkfehler.', signup: null }; }
  }
  async function signupForTrip(tripId, note, days) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const cc = await isComplianceComplete(s.id); if (!cc.complete) return { ok: false, error: (cc.missing || []).indexOf('masernnachweis') !== -1
        ? 'Der Masernschutznachweis fehlt. Ohne ihn dürfen wir dich nicht einsetzen (§ 20 Infektionsschutzgesetz). Bitte leg ihn dem Vorstand vor.'
        : 'Compliance unvollständig oder abgelaufen. Bitte Vorstand kontaktieren.', missing: cc.missing };
    try {
      // 1. Trip prüfen, max_spots ermitteln
      const tripRes = await getTrip(tripId);
      if (!tripRes.ok || !tripRes.trip) return { ok: false, error: 'Reise nicht gefunden.' };
      if (tripRes.trip.status !== 'open') return { ok: false, error: 'Diese Reise nimmt aktuell keine Anmeldungen entgegen.' };

      // 2. Bestehende signups holen, Position bestimmen
      const sRes = await getTripSignups(tripId);
      const active = (sRes.signups || []).filter(x => x.status !== 'cancelled');
      const nextPos = active.length + 1;
      const status = nextPos <= tripRes.trip.max_spots ? 'confirmed' : 'waitlist';

      // 3. Bestehende Anmeldung? (auch stornierte) -> reaktivieren statt 23505-Fehler
      const existing = await getMySignup(tripId);
      let data, error;
      if (existing.ok && existing.signup) {
        if (existing.signup.status !== 'cancelled') {
          return { ok: false, error: 'Sie sind bereits für diese Reise eingetragen.' };
        }
        const upd = await (await sb())
          .from('trip_signups')
          .update({ status, position: nextPos, note: note || null, cancelled_at: null, cancellation_reason: null })
          .eq('id', existing.signup.id)
          .select()
          .single();
        data = upd.data; error = upd.error;
        if (!error) { await (await sb()).from('trip_signup_days').delete().eq('trip_id', tripId).eq('user_id', s.id); }
      } else {
        const ins = await (await sb())
          .from('trip_signups')
          .insert({ trip_id: tripId, user_id: s.id, position: nextPos, status, note: note || null })
          .select()
          .single();
        data = ins.data; error = ins.error;
      }
      if (error) {
        if (error.code === '23505') return { ok: false, error: 'Sie sind bereits für diese Reise eingetragen.' };
        return { ok: false, error: error.message };
      }
      // 4. Tage anlegen (Teil-Reisen). Keine Auswahl = ganze Reise.
      const allDays = enumerateDays(tripRes.trip.start_date, tripRes.trip.end_date);
      let chosen = normalizeDaySelection(days, allDays);
      if (!chosen.length) chosen = allDays.map(day => ({ day, half: 'full' }));
      let daysError = null;
      if (chosen.length) {
        const dayRows = chosen.map(c => ({ signup_id: data.id, trip_id: tripId, user_id: s.id, day: c.day, half: c.half }));
        const { error: dErr } = await insertDayRows(await sb(), dayRows);
        if (dErr) { console.error('[LPR] signupForTrip days:', dErr); daysError = dErr.message; }
      }
      const chosenDays = chosen.map(c => c.day);
      const chosenHalves = {}; chosen.forEach(c => { chosenHalves[c.day] = c.half; });
      return { ok: true, signup: data, waitlist: status === 'waitlist', days: chosenDays, dayHalves: chosenHalves, daysError };
    } catch(e) { console.error('[LPR] signupForTrip:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  // ── Tageshälften (Vormittag / Nachmittag) ──
  // trip_signup_days.half: 'full' | 'am' | 'pm'. Eine Tagesauswahl darf als reines
  // Datums-Array (['2026-08-12', …]) oder als [{day, half}, …] übergeben werden;
  // ein reiner String bedeutet immer den ganzen Tag. Die Halbtags-Information ist
  // reine Planung – die Abrechnung (computeCompensation, Reise-Pfad) zählt weiter
  // nur Tage und bleibt davon unberührt.
  const DAY_HALVES = ['full', 'am', 'pm'];
  function normalizeDaySelection(days, allDays) {
    const out = [];
    const seen = {};
    (Array.isArray(days) ? days : []).forEach(entry => {
      const day = (typeof entry === 'string') ? entry : (entry && entry.day);
      if (!day || seen[day]) return;
      if (allDays && allDays.indexOf(day) === -1) return;
      const raw = (typeof entry === 'string') ? 'full' : (entry && entry.half);
      seen[day] = true;
      out.push({ day, half: DAY_HALVES.indexOf(raw) !== -1 ? raw : 'full' });
    });
    out.sort((a, b) => a.day < b.day ? -1 : (a.day > b.day ? 1 : 0));
    return out;
  }
  // Lesen/Schreiben mit Rückfall auf das Schema ohne half-Spalte, falls die
  // Migration noch nicht ausgeführt wurde: dann verhält sich alles wie bisher.
  function isMissingHalfColumn(error) {
    return !!error && /half/i.test(error.message || '');
  }
  async function selectDayRows(build, cols, colsFallback) {
    const res = await build(cols);
    if (isMissingHalfColumn(res.error)) {
      console.warn('[LPR] trip_signup_days.half fehlt – Migration noch nicht ausgeführt?');
      return await build(colsFallback);
    }
    return res;
  }
  async function insertDayRows(client, rows) {
    const res = await client.from('trip_signup_days').insert(rows);
    if (isMissingHalfColumn(res.error)) {
      const plain = rows.map(r => { const c = Object.assign({}, r); delete c.half; return c; });
      return await client.from('trip_signup_days').insert(plain);
    }
    return res;
  }
  // Tage zwischen zwei ISO-Daten (YYYY-MM-DD) inkl. beider Enden
  function enumerateDays(start, end) {
    if (!start) return [];
    const out = [];
    const sd = new Date(start + 'T00:00:00Z');
    const ed = new Date((end || start) + 'T00:00:00Z');
    if (isNaN(sd) || isNaN(ed) || ed < sd) return [start];
    for (let d = new Date(sd); d <= ed; d.setUTCDate(d.getUTCDate() + 1)) {
      out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }
  // Eigene gewählte Tage für eine Reise
  async function getMySignupDays(tripId) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', days: [], dayHalves: {} };
    try {
      const client = await sb();
      const { data, error } = await selectDayRows(
        cols => client
          .from('trip_signup_days')
          .select(cols)
          .eq('trip_id', tripId)
          .eq('user_id', s.id)
          .order('day', { ascending: true }),
        'day, half', 'day');
      if (error) return { ok: false, error: error.message, days: [], dayHalves: {} };
      const halves = {};
      (data || []).forEach(r => { halves[r.day] = r.half || 'full'; });
      return { ok: true, days: (data || []).map(r => r.day), dayHalves: halves };
    } catch(e) { console.error('[LPR] getMySignupDays:', e); return { ok: false, error: 'Netzwerkfehler.', days: [], dayHalves: {} }; }
  }
  // Eigene Tage ersetzen (nachträglich anpassen)
  async function setMySignupDays(tripId, days) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const mine = await getMySignup(tripId);
      if (!mine.ok || !mine.signup) return { ok: false, error: 'Keine Anmeldung für diese Reise gefunden.' };
      const tripRes = await getTrip(tripId);
      if (!tripRes.ok || !tripRes.trip) return { ok: false, error: 'Reise nicht gefunden.' };
      const allDays = enumerateDays(tripRes.trip.start_date, tripRes.trip.end_date);
      const chosen = normalizeDaySelection(days, allDays);
      if (!chosen.length) return { ok: false, error: 'Bitte mindestens einen Tag wählen.' };
      const client = await sb();
      const { error: delErr } = await client.from('trip_signup_days').delete().eq('trip_id', tripId).eq('user_id', s.id);
      if (delErr) return { ok: false, error: delErr.message };
      const rows = chosen.map(c => ({ signup_id: mine.signup.id, trip_id: tripId, user_id: s.id, day: c.day, half: c.half }));
      const { error: insErr } = await insertDayRows(client, rows);
      if (insErr) return { ok: false, error: insErr.message };
      const halves = {}; chosen.forEach(c => { halves[c.day] = c.half; });
      return { ok: true, days: chosen.map(c => c.day), dayHalves: halves };
    } catch(e) { console.error('[LPR] setMySignupDays:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  // Vorstand: zuteilbare Mitglieder (freigegebene Ehrenamtliche)
  async function listVolunteersAdmin() {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) return { ok: false, error: 'Nur für den Vorstand.', members: [] };
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .select('id, full_name, vereinsnummer, email, role, status')
        .eq('role', 'volunteer')
        .eq('status', 'approved')
        .order('full_name', { ascending: true });
      if (error) return { ok: false, error: error.message, members: [] };
      return { ok: true, members: data || [] };
    } catch(e) { console.error('[LPR] listVolunteersAdmin:', e); return { ok: false, error: 'Netzwerkfehler.', members: [] }; }
  }
  // Vorstand: Mitglied manuell zu einer Reise eintragen (board policy)
  async function addSignupAdmin(tripId, userId, note) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) return { ok: false, error: 'Nur für den Vorstand.' };
    if (!tripId || !userId) return { ok: false, error: 'Ungültige Parameter.' };
    try {
      const tripRes = await getTrip(tripId);
      if (!tripRes.ok || !tripRes.trip) return { ok: false, error: 'Reise nicht gefunden.' };
      const client = await sb();
      const { data: ex, error: exErr } = await client
        .from('trip_signups')
        .select('id, status')
        .eq('trip_id', tripId)
        .eq('user_id', userId)
        .maybeSingle();
      if (exErr) return { ok: false, error: exErr.message };
      if (ex && ex.status !== 'cancelled') return { ok: false, error: 'Diese Person ist bereits eingetragen.' };
      const sRes = await getTripSignups(tripId);
      const active = (sRes.signups || []).filter(x => x.status !== 'cancelled');
      const nextPos = active.length + 1;
      let signup;
      if (ex) {
        const { data, error } = await client.from('trip_signups')
          .update({ status: 'confirmed', position: nextPos, note: note || null, cancelled_at: null, cancellation_reason: null })
          .eq('id', ex.id).select().single();
        if (error) return { ok: false, error: error.message };
        signup = data;
      } else {
        const { data, error } = await client.from('trip_signups')
          .insert({ trip_id: tripId, user_id: userId, position: nextPos, status: 'confirmed', note: note || null })
          .select().single();
        if (error) return { ok: false, error: error.message };
        signup = data;
      }
      return { ok: true, signup };
    } catch(e) { console.error('[LPR] addSignupAdmin:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  // Vorstand: Tage einer Anmeldung final zuteilen/anpassen (board policy)
  async function setSignupDaysAdmin(signupId, tripId, userId, days) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) return { ok: false, error: 'Nur für den Vorstand.' };
    if (!signupId || !tripId || !userId) return { ok: false, error: 'Ungültige Parameter.' };
    try {
      const tripRes = await getTrip(tripId);
      if (!tripRes.ok || !tripRes.trip) return { ok: false, error: 'Reise nicht gefunden.' };
      const allDays = enumerateDays(tripRes.trip.start_date, tripRes.trip.end_date);
      const chosen = normalizeDaySelection(days, allDays);
      const client = await sb();
      const { error: delErr } = await client.from('trip_signup_days').delete().eq('trip_id', tripId).eq('user_id', userId);
      if (delErr) return { ok: false, error: delErr.message };
      if (chosen.length) {
        const rows = chosen.map(c => ({ signup_id: signupId, trip_id: tripId, user_id: userId, day: c.day, half: c.half }));
        const { error: insErr } = await insertDayRows(client, rows);
        if (insErr) return { ok: false, error: insErr.message };
      }
      const halves = {}; chosen.forEach(c => { halves[c.day] = c.half; });
      return { ok: true, days: chosen.map(c => c.day), dayHalves: halves };
    } catch(e) { console.error('[LPR] setSignupDaysAdmin:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  // Vorstand: Mitglied von einer Reise entfernen (Storno durch Vorstand, board policy).
  // Soft-Cancel statt DELETE: Historie bleibt erhalten, Reaktivierung über
  // addSignupAdmin/signupForTrip funktioniert weiterhin (cancelled-Pfad).
  async function removeSignupAdmin(signupId, tripId, userId, reason) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) return { ok: false, error: 'Nur für den Vorstand.' };
    if (!signupId || !tripId || !userId) return { ok: false, error: 'Ungültige Parameter.' };
    try {
      const client = await sb();
      const { error } = await client
        .from('trip_signups')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancellation_reason: (reason || '').trim() || 'Vom Vorstand entfernt' })
        .eq('id', signupId);
      if (error) return { ok: false, error: error.message };
      // Zugeteilte Tage aufräumen, damit Abdeckung/Pauschalen-Planung stimmen
      const { error: dErr } = await client.from('trip_signup_days').delete().eq('trip_id', tripId).eq('user_id', userId);
      if (dErr) console.warn('[LPR] removeSignupAdmin days:', dErr.message);
      return { ok: true };
    } catch(e) { console.error('[LPR] removeSignupAdmin:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  async function cancelSignup(tripId, reason) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const { error } = await (await sb())
        .from('trip_signups')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancellation_reason: (reason || '').trim() || null })
        .eq('trip_id', tripId)
        .eq('user_id', s.id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) { console.error('[LPR] cancelSignup:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  // --- Verfügbarkeit (availabilities) ---
  // Tabelle: availabilities (user_id, date, shift, note)
  // shift_slot ENUM: 'morning' | 'afternoon' | 'night'
  async function getMyAvailability(monthIso) {
    // monthIso optional: '2026-05' filtert auf den Monat
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', availabilities: [] };
    try {
      let q = (await sb())
        .from('availabilities')
        .select('id, date, shift, note')
        .eq('user_id', s.id);
      if (monthIso) {
        const start = monthIso + '-01';
        const [y, m] = monthIso.split('-').map(Number);
        const next = new Date(y, m, 1);
        const end = next.toISOString().slice(0,10);
        q = q.gte('date', start).lt('date', end);
      }
      q = q.order('date', { ascending: true });
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, availabilities: [] };
      return { ok: true, availabilities: data || [] };
    } catch(e) { console.error('[LPR] getMyAvailability:', e); return { ok: false, error: 'Netzwerkfehler.', availabilities: [] }; }
  }
  async function setAvailability(date, shift, note) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!['morning','afternoon','night'].includes(shift)) return { ok: false, error: 'Ungültige Schicht.' };
    const cc = await isComplianceComplete(s.id); if (!cc.complete) return { ok: false, error: (cc.missing || []).indexOf('masernnachweis') !== -1
        ? 'Der Masernschutznachweis fehlt. Ohne ihn dürfen wir dich nicht einsetzen (§ 20 Infektionsschutzgesetz). Bitte leg ihn dem Vorstand vor.'
        : 'Compliance unvollständig oder abgelaufen. Bitte Vorstand kontaktieren.', missing: cc.missing };
    try {
      const { data, error } = await (await sb())
        .from('availabilities')
        .insert({ user_id: s.id, date, shift, note: note || null })
        .select()
        .single();
      if (error) {
        if (error.code === '23505') return { ok: false, error: 'Diese Verfügbarkeit existiert bereits.' };
        return { ok: false, error: error.message };
      }
      return { ok: true, availability: data };
    } catch(e) { console.error('[LPR] setAvailability:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  async function removeAvailability(date, shift) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const { error } = await (await sb())
        .from('availabilities')
        .delete()
        .eq('user_id', s.id)
        .eq('date', date)
        .eq('shift', shift);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) { console.error('[LPR] removeAvailability:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }
  // --- Reise-Anmeldungen (signups) ---
    // Tabelle: signups (id, user_id, trip_id, position, status, signed_at, note)
    // Mit Join auf trips für Reise-Details
    async function getMySignups(filter) {
          const s = getSession();
          if (!s) return { ok: false, error: 'Nicht eingeloggt.', signups: [] };
          try {
                  let q = (await sb())
                    .from('trip_signups')
                    .select('id, trip_id, position, status, signed_at, note, trips(id, title, location, start_date, end_date, rate_override_per_day, status)')
                    .eq('user_id', s.id)
                    .order('start_date', { ascending: false, foreignTable: 'trips' });
                  if (filter && filter.status) q = q.eq('status', filter.status);
                  const { data, error } = await q;
                  if (error) return { ok: false, error: error.message, signups: [] };
                  const rows = data || [];
                  // Individuelle Tage (Teil-Reisen) je Anmeldung mitladen
                  const daysBySignup = {};
                  const halvesBySignup = {};
                  const ids = rows.map(r => r.id);
                  if (ids.length) {
                    const client = await sb();
                    const { data: dayRows, error: dErr } = await selectDayRows(
                      cols => client
                        .from('trip_signup_days')
                        .select(cols)
                        .in('signup_id', ids)
                        .order('day', { ascending: true }),
                      'signup_id, day, half', 'signup_id, day');
                    if (!dErr) {
                      (dayRows || []).forEach(d => {
                        (daysBySignup[d.signup_id] = daysBySignup[d.signup_id] || []).push(d.day);
                        (halvesBySignup[d.signup_id] = halvesBySignup[d.signup_id] || {})[d.day] = d.half || 'full';
                      });
                    } else {
                      console.warn('[LPR] getMySignups days:', dErr.message);
                    }
                  }
                  return { ok: true, signups: rows.map(r => Object.assign({}, r, { days: daysBySignup[r.id] || [], dayHalves: halvesBySignup[r.id] || {} })) };
          } catch(e) { console.error('[LPR] getMySignups:', e); return { ok: false, error: 'Netzwerkfehler.', signups: [] }; }
    }

  
  // --- Sitzwachen-Buchungen (bookings) ---
  // Tabelle: bookings (volunteer_id, request_id, date, shift, hours, compensation_eur, status)
  async function getMyBookings(filter) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', bookings: [] };
    try {
      let q = (await sb())
        .from('bookings')
        .select('id, request_id, clinic_id, date, shift, hours, compensation_eur, status, station, fallnummer, patient_room, patient_flags, patient_notes, patient_count, created_at, station_phone, unterwegs_ts, eta_ts, beginn_zeit, stunden_geplant, kunde_id, profiles!bookings_clinic_id_fkey(full_name)')
        .eq('volunteer_id', s.id)
        .order('date', { ascending: false });
      if (filter && filter.status) q = q.eq('status', filter.status);
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, bookings: [] };
      const bookings = (data || []).map(b => ({
        id: b.id,
        request_id: b.request_id,
        clinic_id: b.clinic_id,
        clinic_name: b.profiles && b.profiles.full_name || (b.kunde_id ? 'Privatauftrag' : null),
        date: b.date,
        shift: b.shift,
        hours: b.hours,
        compensation_eur: b.compensation_eur,
        status: b.status,
        station: b.station,
        fallnummer: b.fallnummer,
        patient_room: b.patient_room,
        patient_flags: b.patient_flags || [],
        patient_notes: b.patient_notes,
        patient_count: b.patient_count || 1,
        created_at: b.created_at,
        station_phone: b.station_phone,
        unterwegs_ts: b.unterwegs_ts,
        eta_ts: b.eta_ts,
        anmeldung_aufnahme: false,
        bestaetigung_durch_verein: false
      }));
      // Klinikname und Klinik-Schalter aus meine_buchung_kliniken(). profiles.full_name
      // ist beim Klinik-Konto die Ansprechperson ("Pflegedienstleitung JVK"), nicht
      // die Klinik — clinic_details duerfen Ehrenamtliche aber nicht lesen.
      // Fehlt die Funktion noch (Push vor Migration AW), bleibt es beim alten Namen.
      if (bookings.length) {
        const { data: kl, error: kErr } = await (await sb()).rpc('meine_buchung_kliniken');
        if (kErr) console.warn('[LPR] meine_buchung_kliniken:', kErr.message);
        const proBuchung = {};
        (kl || []).forEach(k => { proBuchung[k.booking_id] = k; });
        bookings.forEach(b => {
          const k = proBuchung[b.id];
          if (!k) return;
          if (k.klinik) b.clinic_name = k.klinik;
          b.anmeldung_aufnahme = !!k.anmeldung_aufnahme;
          b.bestaetigung_durch_verein = !!k.bestaetigung_durch_verein;
        });
      }
      return { ok: true, bookings };
    } catch(e) { console.error('[LPR] getMyBookings:', e); return { ok: false, error: 'Netzwerkfehler.', bookings: [] }; }
  }

  // --- Abrechnung (claims) ---
  // Ein claim entsteht ausschliesslich dadurch, dass die/der Ehrenamtliche
  // selbst einen Antrag stellt (submitTripClaim/submitSitzClaim) — weder der
  // Abschluss einer Reise noch der einer Sitzwache erzeugt automatisch einen.
  async function getMyClaims(filter) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', claims: [] };
    try {
      let q = (await sb())
        .from('claims')
        .select('id, source_type, trip_signup_id, booking_id, trip_id, amount, amount_breakdown, period_start, period_end, status, submitted_at, approved_at, paid_at, rejected_reason, notes, beleg_nr, pauschale_art, taetigkeit, zweck, ort, zahlweg, auszahlung_am, freibetrag_jahr, nicht_steuerfrei_cents, submitted_to_payroll_at, intake_mail_at, payout_mail_at, kind, auslage_art, nachweis_pfad, mitfahrer_ids')
        .eq('user_id', s.id)
        .order('submitted_at', { ascending: false });
      if (filter && filter.status) q = q.eq('status', filter.status);
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, claims: [] };
      // Vereinsauslagen nennen ihre Reise nur über trip_id. Der Titel ist
      // Beiwerk: sieht das Mitglied die Reise nicht (RLS), bleibt er leer.
      const tids = [...new Set((data || []).map(c => c.trip_id).filter(Boolean))];
      const tripMap = {};
      if (tids.length) {
        const tr = await (await sb()).from('trips').select('id, title').in('id', tids);
        (tr.data || []).forEach(t => { tripMap[t.id] = t.title; });
      }
      return { ok: true, claims: (data || []).map(c => ({ ...c, trip_title: tripMap[c.trip_id] || null })) };
    } catch(e) { console.error('[LPR] getMyClaims:', e); return { ok: false, error: 'Netzwerkfehler.', claims: [] }; }
  }

  // Freibetrag § 3 Nr. 26 EStG (zentral, statt mehrfach hartkodiert)
  const PAUSCHALE_LIMIT = 3300;
  const PAUSCHALE_WARN  = 2800;

  /**
   * Jahres-Stand der eigenen Antraege. Vorstandsregel: Als abgerechnet bzw.
   * ausgezahlt gilt ein Betrag ERST, wenn die Auszahlung angewiesen wurde
   * (status 'paid'). Eingereichte und genehmigte Antraege sind "offen",
   * Entwuerfe und abgelehnte zaehlen nirgends mit.
   *  - paid    → Jahr der Anweisung (paid_at = Zufluss, steuerlich massgeblich)
   *  - pending → Jahr der Einreichung (submitted_at)
   */
  function claimTotals(claims, year, art) {
    const y = Number(year);
    // Seit 17.11.2026 zwei getrennte Toepfe: '26' (Uebungsleiter, Standard)
    // und '26a' (Ehrenamtspauschale). Ohne Angabe zaehlt nur '26'.
    const topf = art === '26a' ? '26a' : '26';
    const num = (v) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
    const yearOf = (...candidates) => {
      for (let i = 0; i < candidates.length; i++) {
        if (!candidates[i]) continue;
        const d = new Date(candidates[i]);
        if (!isNaN(d.getTime())) return d.getFullYear();
      }
      return null;
    };
    let paid = 0, pending = 0;
    (claims || []).forEach(c => {
      if (!c) return;
      // Auslagenersatz (§ 3 Nr. 50 EStG) ist steuerfrei und zaehlt nicht gegen
      // den Uebungsleiterfreibetrag (§ 3 Nr. 26 EStG) — nur Pauschalen zaehlen.
      if (c.kind === 'auslage') return;
      if ((c.pauschale_art === '26a' ? '26a' : '26') !== topf) return;
      if (c.status === 'paid') {
        if (yearOf(c.paid_at, c.approved_at, c.submitted_at, c.created_at) === y) paid += num(c.amount);
      } else if (c.status === 'submitted' || c.status === 'approved') {
        if (yearOf(c.submitted_at, c.created_at) === y) pending += num(c.amount);
      }
    });
    const total = paid + pending;
    return { paid, pending, total, rest: PAUSCHALE_LIMIT - total };
  }

  function _diffDays(startIso, endIso) {
    const a = new Date(startIso); const b = new Date(endIso);
    return Math.round((b - a) / (1000 * 60 * 60 * 24)) + 1; // inkl. beider Tage
  }

  async function calculatePay(ctx) {
    try {
      const role = ctx.role || 'ehrenamt';
      const client = await sb();
      
      // 1) Basisbetrag bestimmen
      let baseAmount, baseSource;
      if (ctx.override_amount != null && !isNaN(Number(ctx.override_amount))) {
        baseAmount = Number(ctx.override_amount);
        baseSource = 'override';
      } else {
        const { data: rateRow, error: rateErr } = await client
          .from('compensation_rates')
          .select('amount')
          .eq('activity', ctx.activity)
          .eq('shift_type', ctx.shift_type)
          .eq('role', role)
          .is('effective_to', null)
          .maybeSingle();
        if (rateErr) return { ok: false, error: 'Tarif konnte nicht geladen werden: ' + rateErr.message };
        if (!rateRow) return { ok: false, error: 'Kein gültiger Tarif für ' + ctx.activity + '/' + ctx.shift_type + '/' + role + ' hinterlegt.' };
        baseAmount = Number(rateRow.amount);
        baseSource = 'tariff';
      }
      
      // 2) Reise-Pfad
      if (ctx.activity === 'reise') {
        // Individuelle Tage (Teil-Reise, ctx.days) haben Vorrang; sonst gesamter
        // Reisezeitraum. Der 0,5-Faktor gilt für den PERSÖNLICHEN An- und
        // Abreisetag der Person (Vorstandsbeschluss 15.04.2026) – auch bei
        // An-/Abreise mitten in der Reise.
        let dayList = null;
        if (Array.isArray(ctx.days) && ctx.days.length) {
          dayList = ctx.days.slice().sort();
        } else {
          if (!ctx.start_date || !ctx.end_date) return { ok: false, error: 'Reise braucht start_date und end_date' };
          const n = Math.round((new Date(ctx.end_date) - new Date(ctx.start_date)) / 86400000) + 1;
          if (n < 1) return { ok: false, error: 'Ungültige Reisedauer' };
          dayList = [];
          const t0 = Date.parse(ctx.start_date + 'T00:00:00Z');
          for (let i = 0; i < n; i++) dayList.push(new Date(t0 + i * 86400000).toISOString().slice(0, 10));
        }
        const days = dayList.length;
        const halfAmount = Number((baseAmount / 2).toFixed(2));
        const breakdown = [];
        let total = 0;
        if (days === 1) {
          breakdown.push({ label: 'Reisetag', date: dayList[0], base: baseAmount, factor: 1, amount: baseAmount });
          total = baseAmount;
        } else {
          breakdown.push({ label: 'Anreisetag (halber Tag)', date: dayList[0], base: baseAmount, factor: 0.5, amount: halfAmount });
          total += halfAmount;
          const midDays = days - 2;
          if (midDays > 0) {
            const midAmount = Number((midDays * baseAmount).toFixed(2));
            breakdown.push({ label: 'Volltage', count: midDays, base: baseAmount, factor: 1, amount: midAmount });
            total += midAmount;
          }
          breakdown.push({ label: 'Abreisetag (halber Tag)', date: dayList[days - 1], base: baseAmount, factor: 0.5, amount: halfAmount });
          total += halfAmount;
        }
        total = Number(total.toFixed(2));
        return { ok: true, base_source: baseSource, base_amount: baseAmount, supplements_applied: [], breakdown, total, currency: 'EUR', period_start: dayList[0], period_end: dayList[days - 1], days_count: days };
      }
      
      // 3) Sitzwache-Pfad
      if (ctx.activity === 'sitzwache') {
        const shiftLabels = { morning: 'Frühdienst (06:00–14:00)', afternoon: 'Spätdienst (14:00–22:00)', night: 'Nachtdienst (22:00–06:00)' };
        const label = shiftLabels[ctx.shift_type] || 'Sitzwache';
        
        // Zuschlaege laden
        const today = new Date().toISOString().split('T')[0];
        const { data: supps } = await client
          .from('pay_supplements')
          .select('*')
          .eq('active', true)
          .lte('effective_from', today);
        
        const applicable = [];
        const dateObj = ctx.date ? new Date(ctx.date) : new Date();
        const weekday = dateObj.getDay() === 0 ? 7 : dateObj.getDay();
        
        for (const s of (supps || [])) {
          if (s.effective_to && new Date(s.effective_to) < dateObj) continue;
          if (s.applies_to_activity && s.applies_to_activity !== 'sitzwache' && s.applies_to_activity !== '*') continue;
          if (s.applies_to_shift_type && s.applies_to_shift_type !== ctx.shift_type) continue;
          if (s.applies_to_role && s.applies_to_role !== role) continue;
          let matches = false;
          if (s.condition_type === 'always') matches = true;
          else if (s.condition_type === 'weekday') {
            const days = (s.condition_value && s.condition_value.days) || [];
            matches = days.includes(weekday);
          } else if (s.condition_type === 'date_range') {
            const cv = s.condition_value || {};
            const from = cv.from ? new Date(cv.from) : null;
            const to = cv.to ? new Date(cv.to) : null;
            matches = (!from || dateObj >= from) && (!to || dateObj <= to);
          }
          if (matches) applicable.push(s);
        }
        
        let suppTotal = 0;
        const suppDetails = [];
        for (const s of applicable) {
          const v = Number(s.bonus_value || 0);
          const amt = s.bonus_type === 'percent' ? Number((baseAmount * v / 100).toFixed(2)) : v;
          suppTotal += amt;
          suppDetails.push({ name: s.name, type: s.bonus_type, value: v, amount: amt });
        }
        
        const breakdown = [{ label: 'Sitzwache ' + label, date: ctx.date, base: baseAmount, factor: 1, amount: baseAmount }];
        for (const sd of suppDetails) {
          breakdown.push({ label: 'Zuschlag: ' + sd.name + ' (' + (sd.type === 'percent' ? sd.value + ' %' : '+' + sd.value + ' €') + ')', amount: sd.amount });
        }
        const total = Number((baseAmount + suppTotal).toFixed(2));
        
        return { ok: true, base_source: baseSource, base_amount: baseAmount, supplements_applied: suppDetails, breakdown, total, currency: 'EUR' };
      }
      
      return { ok: false, error: 'Unbekannte Aktivität: ' + ctx.activity };
    } catch(e) {
      console.error('[LPR] calculatePay:', e);
      return { ok: false, error: 'Netzwerkfehler bei Tarif-Berechnung.' };
    }
  }

  /**
   * §11a-Riegel: Vorstandsmitglieder duerfen Einsaetze fahren, aber solange die
   * Satzungsfrage offen ist keine Pauschale beantragen. Der Schalter ist
   * profiles.pauschale_berechtigt — ein UPDATE macht die Sperre wieder auf.
   *
   * Gesperrt wird nur bei explizitem false. Fehlt die Spalte im Profil-Read,
   * soll niemand versehentlich ausgesperrt werden.
   *
   * Liefert null (frei) oder den Text, der der Person angezeigt wird.
   */
  function pauschaleGesperrt(profile) {
    if (!profile || profile.pauschale_berechtigt !== false) return null;
    return 'Für Vorstandsmitglieder sind Aufwandsentschädigungen derzeit ausgesetzt, '
         + 'bis die Satzungsfrage nach § 11a geklärt ist. Dein Einsatz ist vollständig '
         + 'erfasst und bleibt es — der Antrag lässt sich nachholen, sobald die Sperre '
         + 'aufgehoben wird. Bei Fragen bitte im Vereinsbüro melden.';
  }

  // ════════════════════════════════════════════════════════════════════════
  // Sitzwachen-Einsatzdoku
  //
  // Geschrieben wird ausschliesslich ueber RPCs — auf einsaetze,
  // einsatz_ereignisse und einsatz_abschluss gibt es bewusst keine
  // Schreib-Policies. Die Funktionen hier sind nur Zustellung; jede Regel
  // (Compliance, Pausen-Paarung, Unterschriftspflicht, GoBD) steht in der
  // Datenbank und gilt auch dann, wenn dieser Client sich irrt.
  // ════════════════════════════════════════════════════════════════════════

  const EINSATZ_PUFFER = 'lpr-einsatz-puffer-v1';

  /**
   * Was heute ansteht. Liefert einen bereits laufenden Einsatz (der hat immer
   * Vorrang) und die Buchungen, zu denen sich einer starten laesst.
   *
   * Fenster ist heute ±1 Tag, weil der Nachtdienst ueber Mitternacht laeuft —
   * dieselbe Spanne, die einsatz_starten serverseitig akzeptiert.
   */
  async function getEinsatzKontext() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const client = await sb();
      const heute = new Date();
      const tag = d => new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + d)
        .toLocaleDateString('sv-SE'); // sv-SE liefert YYYY-MM-DD

      const [einsRes, bkRes] = await Promise.all([
        client.from('einsaetze')
          .select('id, booking_id, station, fallnummer, fallnummer_quelle, beginn_ts, ende_ts, status, offline_sync')
          .eq('volunteer_id', s.id).eq('status', 'laufend').limit(1),
        client.from('bookings')
          .select('id, date, shift, status, station, fallnummer, clinic_id, kunde_id, beginn_zeit, stunden_geplant, profiles!bookings_clinic_id_fkey(full_name)')
          .eq('volunteer_id', s.id)
          .gte('date', tag(-1)).lte('date', tag(1))
          .in('status', ['planned', 'confirmed'])
          .order('date')
      ]);

      if (einsRes.error) return { ok: false, error: einsRes.error.message };
      if (bkRes.error)   return { ok: false, error: bkRes.error.message };

      const laufend = (einsRes.data || [])[0] || null;
      let laufendeBuchung = null;
      if (laufend) {
        const { data } = await client.from('bookings')
          .select('id, date, shift, station, fallnummer, kunde_id, beginn_zeit, stunden_geplant, profiles!bookings_clinic_id_fkey(full_name)')
          .eq('id', laufend.booking_id).maybeSingle();
        laufendeBuchung = data || null;
      }

      const map = b => ({
        id: b.id, date: b.date, shift: b.shift, status: b.status,
        station: b.station, fallnummer: b.fallnummer,
        beginn_zeit: b.beginn_zeit || null, stunden_geplant: b.stunden_geplant || null,
        // Privatauftrag: keine Klinik, keine Fall-Nummer. Der Einsatzort
        // (Einrichtung, Wohnbereich) steht in station.
        privat: !!b.kunde_id,
        klinik: (b.profiles && b.profiles.full_name) || (b.kunde_id ? 'Privatauftrag' : 'Klinik')
      });

      return {
        ok: true,
        laufend,
        laufendeBuchung: laufendeBuchung ? map(laufendeBuchung) : null,
        buchungen: (bkRes.data || []).map(map)
      };
    } catch(e) {
      console.error('[LPR] getEinsatzKontext:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Zu einer Liste von Buchungen: welche Einsaetze haengen daran und wurde
   * unterschrieben? Getrennte Abfrage statt PostgREST-Verschachtelung, damit
   * es nicht an Beziehungsnamen haengt.
   *
   * RLS entscheidet, wer was sieht: der Vorstand alles, die Klinik nur die
   * Einsaetze zu ihren eigenen Buchungen. Der Vermerk kommt nur mit, wenn die
   * abfragende Rolle ihn ohnehin lesen darf.
   *
   * Liefert ein Objekt { <booking_id>: { status, kategorie, vermerk } }.
   */
  async function getEinsatzInfoFuerBuchungen(bookingIds) {
    const ids = (bookingIds || []).filter(Boolean);
    if (!ids.length) return { ok: true, info: {} };
    try {
      const client = await sb();
      const { data: eins, error: e1 } = await client
        .from('einsaetze')
        .select('id, booking_id, status, beginn_ts')
        .in('booking_id', ids)
        .neq('status', 'storniert');
      if (e1) return { ok: false, error: e1.message, info: {} };
      if (!eins || !eins.length) return { ok: true, info: {} };

      const { data: absch, error: e2 } = await client
        .from('einsatz_abschluss')
        .select('einsatz_id, unterschrift_status, keine_unterschrift_kategorie, keine_unterschrift_vermerk')
        .in('einsatz_id', eins.map(e => e.id));
      if (e2) return { ok: false, error: e2.message, info: {} };

      const proEinsatz = {};
      (absch || []).forEach(a => { proEinsatz[a.einsatz_id] = a; });

      const info = {};
      eins.forEach(e => {
        const a = proEinsatz[e.id];
        info[e.booking_id] = {
          einsatz_id: e.id,
          einsatz_status: e.status,
          beginn_ts: e.beginn_ts,
          unterschrift_status: a ? a.unterschrift_status : null,
          kategorie: a ? a.keine_unterschrift_kategorie : null,
          vermerk:   a ? a.keine_unterschrift_vermerk : null
        };
      });
      return { ok: true, info };
    } catch(e) {
      console.error('[LPR] getEinsatzInfoFuerBuchungen:', e);
      return { ok: false, error: 'Netzwerkfehler.', info: {} };
    }
  }

  /** Anzeigetexte fuer den Grund — an einer Stelle, damit sie ueberall gleich lauten. */
  const KEINE_UNTERSCHRIFT_LABEL = {
    notfall_station: 'Notfall auf der Station',
    schichtwechsel:  'Schichtwechsel — niemand verfügbar',
    abgelehnt:       'Pflegekraft lehnt Unterschrift ab',
    sonstiges:       'Anderer Grund'
  };

  /**
   * Kommt nach diesem Dienst ein Vereinsmitglied (Migration CJ)?
   * Liefert { abloesung, beginn 'HH:MM', selbst, dienstende 'HH:MM' } — keine
   * Namen. Gleicher Ort = gleiche Klinik bzw. gleicher Kunde und gleiche
   * Station, Beginn bis 30 Minuten um das eigene Dienstende.
   */
  async function meineAbloesung(bookingId) {
    try {
      const { data, error } = await (await sb()).rpc('meine_abloesung', { p_booking: bookingId });
      if (error || !data) return { ok: false };
      return Object.assign({ ok: true }, data);
    } catch(e) { return { ok: false }; }
  }

  async function einsatzStarten(bookingId, fallnummer, clientTs) {
    try {
      const { data, error } = await (await sb()).rpc('einsatz_starten', {
        p_booking_id: bookingId,
        p_fallnummer: fallnummer || null,
        p_client_ts:  clientTs || null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, einsatz: Array.isArray(data) ? data[0] : data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function einsatzEreignis(einsatzId, typ, kategorie, stichwort, clientTs) {
    try {
      const { data, error } = await (await sb()).rpc('einsatz_ereignis', {
        p_einsatz_id: einsatzId,
        p_typ:        typ,
        p_kategorie:  kategorie || null,
        p_stichwort:  stichwort || null,
        p_client_ts:  clientTs || new Date().toISOString()
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, ereignis: Array.isArray(data) ? data[0] : data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function getEinsatzEreignisse(einsatzId) {
    try {
      const { data, error } = await (await sb())
        .from('einsatz_ereignisse')
        .select('id, typ, server_ts, client_ts, kategorie, stichwort')
        .eq('einsatz_id', einsatzId)
        .order('server_ts');
      if (error) return { ok: false, error: error.message, ereignisse: [] };
      return { ok: true, ereignisse: data || [] };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', ereignisse: [] }; }
  }

  /**
   * Unterschrift in den privaten Bucket. Pfad {user_id}/{einsatz_id}.png —
   * dieselbe Konvention wie claim-pdfs, und einsatz_abschliessen prueft
   * serverseitig, dass der Pfad im eigenen Ordner liegt.
   */
  async function uploadUnterschrift(einsatzId, blob) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const pfad = s.id + '/' + einsatzId + '.png';
      const { error } = await (await sb()).storage
        .from('einsatz-unterschriften')
        .upload(pfad, blob, { contentType: 'image/png', upsert: false });
      if (error) return { ok: false, error: 'Unterschrift konnte nicht gespeichert werden: ' + error.message };
      return { ok: true, pfad };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler beim Hochladen.' }; }
  }

  /**
   * Zwei Wege, beide serverseitig geprueft:
   *   'geleistet'      → Unterschrift Pflicht, kein Grund
   *   'nicht_geleistet' → keine Unterschrift, Kategorie Pflicht
   * Die RPC lehnt jede andere Kombination ab; diese Funktion stellt nur zu.
   */
  async function einsatzAbschliessen(einsatzId, taetigkeiten, unterschriftPfad, pflegeName, clientTs, ohneUnterschrift) {
    try {
      const o = ohneUnterschrift || null;
      const { data, error } = await (await sb()).rpc('einsatz_abschliessen', {
        p_einsatz_id:        einsatzId,
        p_taetigkeiten:      taetigkeiten || [],
        p_unterschrift_path: o ? null : unterschriftPfad,
        p_pflege_name:       o ? null : (pflegeName || null),
        p_client_ts:         clientTs || null,
        p_unterschrift_status:          o ? 'nicht_geleistet' : 'geleistet',
        p_keine_unterschrift_kategorie: o ? o.kategorie : null,
        p_keine_unterschrift_vermerk:   o ? (o.vermerk || null) : null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, einsatz: Array.isArray(data) ? data[0] : data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Netto-Minuten aus der Datenbank. Dieselbe Funktion, aus der auch
   * bookings.hours entsteht — damit zeigt der Abschluss-Bildschirm exakt das,
   * was spaeter auf der Rechnung steht. Die Rundung im Browser wich davon ab.
   */
  async function einsatzNettoMinuten(einsatzId) {
    try {
      const { data, error } = await (await sb()).rpc('einsatz_netto_minuten', { p_einsatz_id: einsatzId });
      if (error) return { ok: false, error: error.message };
      return { ok: true, minuten: Number(data) };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  // ── Vorstands-Aktionen auf Einsaetzen ────────────────────────────────────
  // Alle drei sind board-only; die Pruefung sitzt in der jeweiligen RPC, nicht
  // hier. Diese Funktionen stellen nur zu.

  async function einsatzStornieren(einsatzId, grund) {
    try {
      const { data, error } = await (await sb()).rpc('einsatz_stornieren', {
        p_einsatz_id: einsatzId, p_grund: grund
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, einsatz: Array.isArray(data) ? data[0] : data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function einsatzReaktivieren(einsatzId, grund) {
    try {
      const { data, error } = await (await sb()).rpc('einsatz_reaktivieren', {
        p_einsatz_id: einsatzId, p_grund: grund
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, einsatz: Array.isArray(data) ? data[0] : data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Papier-Stundenzettel nachtragen. beginn/ende als ISO-Zeitstempel,
   * pausenMinuten als ganze Zahl. Die RPC prueft Plausibilitaet (Ende nach
   * Beginn, nicht in der Zukunft, Pause kuerzer als der Einsatz).
   */
  async function einsatzNacherfassen(bookingId, beginnIso, endeIso, taetigkeiten,
                                     pausenMinuten, pflegeName, fallnummer) {
    try {
      const { data, error } = await (await sb()).rpc('einsatz_nacherfassen', {
        p_booking_id:     bookingId,
        p_beginn_ts:      beginnIso,
        p_ende_ts:        endeIso,
        p_taetigkeiten:   taetigkeiten || [],
        p_pausen_minuten: pausenMinuten || 0,
        p_pflege_name:    pflegeName || null,
        p_fallnummer:     fallnummer || null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, einsatz: Array.isArray(data) ? data[0] : data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  // ── Zeitnachweis zur Sitzwachen-Rechnung ─────────────────────────────────
  // Board-only; die Pruefung sitzt in den RPCs und in den Storage-Policies.

  /** Alle Dienste der Rechnung samt Zeiten und Bestaetigung. */
  async function getZeitnachweis(invoiceId) {
    try {
      const { data, error } = await (await sb()).rpc('zeitnachweis_fuer_rechnung', { p_invoice: invoiceId });
      if (error) return { ok: false, error: error.message };
      if (!data || typeof data !== 'object') return { ok: false, error: 'Keine Daten.' };
      return { ok: true, daten: data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Vorstandsbestaetigung: erst das Unterschriftsbild in den eigenen Ordner
   * (die Policy erlaubt nur {auth.uid}/…), dann die RPC. Liegt vom
   * gescheiterten Vorversuch schon eine Datei unter dem Namen, bekommt der
   * neue Versuch einen Zeitstempel — ueberschrieben wird nie (upsert false).
   */
  async function einsatzVorstandBestaetigen(einsatzId, grund, blob) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!blob) return { ok: false, error: 'Unterschrift fehlt.' };
    try {
      const client = await sb();
      const bucket = client.storage.from('einsatz-unterschriften');
      let pfad = s.id + '/' + einsatzId + '-vorstand.png';
      let up = await bucket.upload(pfad, blob, { contentType: 'image/png', upsert: false });
      if (up.error && /exist|duplicate|409/i.test(String(up.error.message || '') + ' ' + String(up.error.statusCode || ''))) {
        pfad = s.id + '/' + einsatzId + '-vorstand-' + Date.now() + '.png';
        up = await bucket.upload(pfad, blob, { contentType: 'image/png', upsert: false });
      }
      if (up.error) return { ok: false, error: 'Unterschrift konnte nicht gespeichert werden: ' + up.error.message };
      const { data, error } = await client.rpc('einsatz_vorstand_bestaetigen', {
        p_einsatz: einsatzId, p_grund: grund, p_unterschrift_path: pfad
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data, pfad };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Signierte Links (1 Stunde) fuer Unterschriftsbilder, gesammelt in einem Aufruf. */
  async function unterschriftUrls(paths) {
    const liste = Array.from(new Set((paths || []).filter(Boolean)));
    if (!liste.length) return { ok: true, urls: {} };
    try {
      const { data, error } = await (await sb()).storage
        .from('einsatz-unterschriften').createSignedUrls(liste, 3600);
      if (error) return { ok: false, error: error.message, urls: {} };
      const urls = {};
      (data || []).forEach(d => { if (d && d.path && d.signedUrl) urls[d.path] = d.signedUrl; });
      return { ok: true, urls };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', urls: {} }; }
  }

  // ── Rechnungsversand (rv1) ───────────────────────────────────────────────
  // Board-only. Rechnung und Zeitnachweis liegen als PDF im privaten Bucket
  // 'rechnungen' unter <invoice_id>/…; der Bucket kennt kein Update und kein
  // Loeschen — jede Datei bekommt deshalb einen Zeitstempel im Namen.
  const RECHNUNG_BUCKET = 'rechnungen';

  // html2pdf.js (bringt html2canvas und jsPDF mit) wird erst geladen, wenn ein
  // PDF gebraucht wird. Mit Integritaetspruefung: die Datei kommt von einem CDN.
  const HTML2PDF_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.14.0/html2pdf.bundle.min.js';
  const HTML2PDF_SRI = 'sha512-+9GoO5OUX2MmPRHUH5dnOY+KGReMLcxywEvQxvAI0y5JxXh/lkz99dKj4xdYfODP3dMFsoZRz4CF/vHcaqa2Ag==';
  let _html2pdfPromise = null;
  function ladeHtml2pdf() {
    if (global.html2pdf) return Promise.resolve(global.html2pdf);
    if (_html2pdfPromise) return _html2pdfPromise;
    _html2pdfPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = HTML2PDF_SRC;
      s.integrity = HTML2PDF_SRI;
      s.crossOrigin = 'anonymous';
      s.onload = () => global.html2pdf ? resolve(global.html2pdf) : reject(new Error('html2pdf fehlt nach dem Laden.'));
      s.onerror = () => { _html2pdfPromise = null; reject(new Error('Die PDF-Bibliothek konnte nicht geladen werden.')); };
      document.head.appendChild(s);
    });
    return _html2pdfPromise;
  }

  /**
   * Stand des Zeitnachweises: {art, vollstaendig, dienste?, offen?, ohne_einsatz?, grund?}.
   * Bei 'papier' kommt der hinterlegte Pfad dazu (pfad), damit die Seite den
   * Scan anzeigen und beim Versand mitschicken kann.
   */
  async function getZeitnachweisStatus(invoiceId) {
    try {
      const client = await sb();
      const { data, error } = await client.rpc('zeitnachweis_status', { p_invoice: invoiceId });
      if (error) return { ok: false, error: error.message };
      if (!data || typeof data !== 'object') return { ok: false, error: 'Keine Daten.' };
      const status = Object.assign({}, data);
      status.pfad = null;
      if (status.art === 'papier') {
        const r = await client.from('invoices').select('nachweis_pfad').eq('id', invoiceId).maybeSingle();
        if (!r.error && r.data) status.pfad = r.data.nachweis_pfad || null;
      }
      return { ok: true, status };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  const NACHWEIS_TYPEN = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

  /** Papier-Zeitnachweis (Scan) an einen Entwurf haengen. */
  async function rechnungNachweisHochladen(invoiceId, file) {
    if (!file) return { ok: false, error: 'Bitte eine Datei wählen.' };
    if (file.size > 20 * 1024 * 1024) return { ok: false, error: 'Die Datei ist größer als 20 MB.' };
    let ext = String(file.name || '').split('.').pop().toLowerCase();
    if (!NACHWEIS_TYPEN[ext]) {
      ext = Object.keys(NACHWEIS_TYPEN).find(k => NACHWEIS_TYPEN[k] === file.type) || '';
    }
    if (!NACHWEIS_TYPEN[ext]) return { ok: false, error: 'Bitte ein PDF, JPG oder PNG wählen.' };
    if (ext === 'jpeg') ext = 'jpg';
    try {
      const client = await sb();
      const pfad = invoiceId + '/nachweis-' + Date.now() + '.' + ext;
      const up = await client.storage.from(RECHNUNG_BUCKET)
        .upload(pfad, file, { upsert: false, contentType: NACHWEIS_TYPEN[ext] });
      if (up.error) return { ok: false, error: 'Hochladen fehlgeschlagen: ' + up.error.message };
      const { error } = await client.rpc('rechnung_nachweis_setzen', { p_invoice: invoiceId, p_pfad: pfad });
      if (error) return { ok: false, error: error.message };
      return { ok: true, pfad };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Signierter Link (5 Minuten) auf eine Datei im Rechnungs-Bucket. */
  async function rechnungDateiUrl(pfad) {
    try {
      const { data, error } = await (await sb()).storage.from(RECHNUNG_BUCKET).createSignedUrl(pfad, 300);
      if (error || !data) return { ok: false, error: error ? error.message : 'Kein Link erhalten.' };
      return { ok: true, url: data.signedUrl };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  // Die Function antwortet mit {ok, status, fehler?}. Bei einem Nicht-2xx
  // steckt die Antwort im context des Fehlers — dort nachlesen, sonst bliebe
  // nur "non-2xx status code" ohne den eigentlichen Grund.
  async function _versandFunktion(body) {
    const { data, error } = await (await sb()).functions.invoke('rechnung-versenden', { body });
    if (error) {
      let fehler = error.message;
      try {
        const j = error.context && typeof error.context.json === 'function' ? await error.context.json() : null;
        if (j && (j.fehler || j.error)) fehler = j.fehler || j.error;
      } catch(e) { /* bleibt bei error.message */ }
      return { ok: false, status: 'fehler', fehler };
    }
    if (!data || data.ok === false) {
      return { ok: false, status: (data && data.status) || 'fehler', fehler: (data && (data.fehler || data.error)) || 'Versand fehlgeschlagen.' };
    }
    return { ok: true, status: data.status || 'versendet', fehler: null };
  }

  // Ein Blob aus einem iframe stammt aus einem anderen Realm; instanceof Blob
  // schlaegt dann fehl. Deshalb hier immer in einen eigenen Blob umpacken.
  async function _alsPdfBlob(b) {
    return new Blob([await b.arrayBuffer()], { type: 'application/pdf' });
  }

  /**
   * PDFs einer festgeschriebenen Rechnung sichern: in den Bucket legen und fuer
   * die Drive-Ablage anmelden. Gilt fuer JEDE Rechnung, nicht nur fuer den
   * Mailversand. nachweisBlob = erzeugter Zeitnachweis (digital), nachweisPfad
   * = bereits hinterlegter Scan (papier). Liefert die Pfade fuer den Versand.
   */
  async function rechnungPdfsSichern(invoiceId, rechnungBlob, nachweisBlob, nachweisPfad) {
    if (!rechnungBlob) return { ok: false, error: 'Das Rechnungs-PDF fehlt.' };
    try {
      const client = await sb();
      const inv = await client.from('invoices').select('invoice_no, status').eq('id', invoiceId).maybeSingle();
      if (inv.error || !inv.data) return { ok: false, error: inv.error ? inv.error.message : 'Rechnung nicht gefunden.' };
      if (!inv.data.invoice_no) return { ok: false, error: 'Die Rechnung ist noch nicht festgeschrieben.' };
      const bucket = client.storage.from(RECHNUNG_BUCKET);
      const nr = String(inv.data.invoice_no).replace(/[^A-Za-z0-9_-]+/g, '-');
      const rPfad = invoiceId + '/rechnung-' + nr + '-' + Date.now() + '.pdf';
      const up = await bucket.upload(rPfad, await _alsPdfBlob(rechnungBlob), { upsert: false, contentType: 'application/pdf' });
      if (up.error) return { ok: false, error: 'Rechnungs-PDF konnte nicht abgelegt werden: ' + up.error.message };
      let nPfad = nachweisPfad || null;
      if (nachweisBlob) {
        nPfad = invoiceId + '/zeitnachweis-' + nr + '-' + Date.now() + '.pdf';
        const up2 = await bucket.upload(nPfad, await _alsPdfBlob(nachweisBlob), { upsert: false, contentType: 'application/pdf' });
        if (up2.error) return { ok: false, error: 'Zeitnachweis-PDF konnte nicht abgelegt werden: ' + up2.error.message };
      }
      const a1 = await client.rpc('rechnung_ablage_anmelden', { p_invoice: invoiceId, p_art: 'rechnung', p_pfad: rPfad });
      if (a1.error) return { ok: false, error: 'Ablage nicht angemeldet: ' + a1.error.message };
      if (nPfad) {
        const a2 = await client.rpc('rechnung_ablage_anmelden', { p_invoice: invoiceId, p_art: 'zeitnachweis', p_pfad: nPfad });
        if (a2.error) return { ok: false, error: 'Ablage des Zeitnachweises nicht angemeldet: ' + a2.error.message };
      }
      return { ok: true, rechnungPfad: rPfad, nachweisPfad: nPfad };
    } catch(e) {
      console.error('[LPR] rechnungPdfsSichern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Festgeschriebene Rechnung verschicken: Versandzeile mit den schon
   * gesicherten PDFs anlegen (rechnungPdfsSichern), dann die Function rufen.
   */
  async function rechnungVersenden(invoiceId, pfade) {
    if (!pfade || !pfade.rechnungPfad) return { ok: false, status: 'fehler', fehler: 'Das Rechnungs-PDF fehlt.' };
    try {
      const { data: versandId, error } = await (await sb()).rpc('rechnung_versand_anlegen', {
        p_invoice: invoiceId, p_rechnung_pfad: pfade.rechnungPfad, p_nachweis_pfad: pfade.nachweisPfad || null
      });
      if (error) return { ok: false, status: 'fehler', fehler: error.message };
      const res = await _versandFunktion({ versand_id: versandId });
      res.versand_id = versandId;
      return res;
    } catch(e) {
      console.error('[LPR] rechnungVersenden:', e);
      return { ok: false, status: 'fehler', fehler: 'Netzwerkfehler.' };
    }
  }

  /** Drive-Ablage einer Rechnung (je Art hoechstens eine Zeile). */
  async function listRechnungAblage(invoiceId) {
    try {
      const { data, error } = await (await sb()).from('rechnung_ablage')
        .select('id, art, pfad, angelegt_am, drive_link, abgelegt_am, versuche, fehler')
        .eq('invoice_id', invoiceId);
      if (error) return { ok: false, error: error.message, ablage: [] };
      return { ok: true, ablage: data || [] };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', ablage: [] }; }
  }

  /**
   * Festgeschriebene Rechnungen ohne angemeldetes Rechnungs-PDF (Browser beim
   * Festschreiben geschlossen, oder vor der Drive-Ablage festgeschrieben).
   */
  async function rechnungenOhneAblage() {
    try {
      const client = await sb();
      const [inv, abl] = await Promise.all([
        client.from('invoices').select('id, invoice_no, invoice_date').neq('status', 'draft').not('invoice_no', 'is', null),
        client.from('rechnung_ablage').select('invoice_id').eq('art', 'rechnung')
      ]);
      if (inv.error || abl.error) return { ok: false, error: (inv.error || abl.error).message, rechnungen: [] };
      const da = new Set((abl.data || []).map(a => a.invoice_id));
      const fehlt = (inv.data || []).filter(i => !da.has(i.id))
        .sort((a, b) => String(a.invoice_no).localeCompare(String(b.invoice_no)));
      return { ok: true, rechnungen: fehlt };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', rechnungen: [] }; }
  }

  /** Versandversuche einer Rechnung, neueste zuerst. */
  async function listRechnungVersand(invoiceId) {
    try {
      const { data, error } = await (await sb()).from('rechnung_versand')
        .select('id, invoice_id, an, kopie, rechnung_pfad, nachweis_pfad, status, fehler, angelegt_am, versendet_am')
        .eq('invoice_id', invoiceId).order('angelegt_am', { ascending: false });
      if (error) return { ok: false, error: error.message, versand: [] };
      return { ok: true, versand: data || [] };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', versand: [] }; }
  }

  /** Dieselbe Versandzeile noch einmal schicken (gleiche PDFs). */
  async function rechnungErneutSenden(versandId) {
    try { return await _versandFunktion({ versand_id: versandId, erneut: true }); }
    catch(e) { return { ok: false, status: 'fehler', fehler: 'Netzwerkfehler.' }; }
  }

  /** Anzeigetexte der Positivliste — an einer Stelle fuer alle Oberflaechen. */
  const TAETIGKEIT_LABEL = {
    anwesenheit_sichtkontakt: 'Anwesenheit & Sichtkontakt',
    gespraech:                'Gespräche geführt',
    vorgelesen:               'Vorgelesen',
    orientierung:             'Orientierung gegeben',
    beruhigt:                 'Beruhigt',
    mahlzeit_gesellschaft:    'Gesellschaft bei der Mahlzeit'
  };

  /**
   * Kleines Sicherheitsnetz gegen Reload, Absturz und kurze Funkloecher:
   * der Stand des laufenden Einsatzes liegt zusaetzlich lokal. Das ersetzt
   * KEINEN echten Offline-Betrieb — es sorgt nur dafuer, dass ein
   * geschlossener Browser nicht die Arbeit einer Nachtschicht kostet.
   */
  function einsatzPufferLesen() {
    try { return JSON.parse(localStorage.getItem(EINSATZ_PUFFER) || 'null'); }
    catch(e) { return null; }
  }
  function einsatzPufferSchreiben(zustand) {
    try { localStorage.setItem(EINSATZ_PUFFER, JSON.stringify(zustand || {})); } catch(e) {}
  }
  function einsatzPufferLeeren() {
    try { localStorage.removeItem(EINSATZ_PUFFER); } catch(e) {}
  }

  async function submitTripClaim(signupId, notes) {
    try {
      const session = getSession();
      if (!session) return { ok: false, error: 'Nicht eingeloggt.' };
      
      const profileResp = await getMyProfile();
      if (!profileResp.ok) return { ok: false, error: 'Profil konnte nicht geladen werden.' };
      const gesperrt = pauschaleGesperrt(profileResp.profile);
      if (gesperrt) return { ok: false, error: gesperrt };
      if (!profileResp.profile.iban) return { ok: false, error: 'Bitte erst IBAN im Profil hinterlegen.' };
      
      const client = await sb();
      const { data: signup, error: suErr } = await client
        .from('trip_signups')
        .select('id, status, user_id, trip_id, trips(id, title, start_date, end_date, rate_override_per_day)')
        .eq('id', signupId)
        .maybeSingle();
      if (suErr || !signup) return { ok: false, error: 'Signup nicht gefunden.' };
      if (signup.user_id !== session.id) return { ok: false, error: 'Dieser Signup gehört nicht dir.' };
      if (signup.status !== 'confirmed') return { ok: false, error: 'Signup nicht bestätigt (Status: ' + signup.status + ').' };
      if (!signup.trips) return { ok: false, error: 'Reise-Daten fehlen.' };
      const trip = signup.trips;
      
      const { data: existingClaims } = await client
        .from('claims')
        .select('id, status')
        .eq('trip_signup_id', signupId);
      const blocking = (existingClaims || []).find(c => c.status !== 'rejected' && c.status !== 'draft');
      if (blocking) return { ok: false, error: 'Für diese Reise existiert bereits ein Antrag (Status: ' + blocking.status + ').' };
      
      // Individuelle Tage der Anmeldung laden (Teil-Reise). Ohne Einträge in
      // trip_signup_days gilt der gesamte Reisezeitraum.
      const { data: dayRows, error: dayErr } = await client
        .from('trip_signup_days')
        .select('day')
        .eq('signup_id', signupId)
        .order('day', { ascending: true });
      if (dayErr) return { ok: false, error: 'Reisetage konnten nicht geladen werden: ' + dayErr.message };
      const personalDays = (dayRows || []).map(r => r.day);
      
      const calc = await calculatePay({
        activity: 'reise',
        shift_type: 'day',
        role: 'ehrenamt',
        override_amount: trip.rate_override_per_day,
        start_date: trip.start_date,
        end_date: trip.end_date,
        days: personalDays
      });
      if (!calc.ok) return { ok: false, error: calc.error };
      
      const { data: claim, error: insErr } = await client
        .from('claims')
        .insert({
          user_id: session.id,
          source_type: 'trip',
          trip_signup_id: signupId,
          amount: calc.total,
          amount_breakdown: calc.breakdown,
          period_start: calc.period_start || trip.start_date,
          period_end: calc.period_end || trip.end_date,
          status: 'submitted',
          notes: notes || null
        })
        .select()
        .single();
      if (insErr) return { ok: false, error: 'Antrag konnte nicht gespeichert werden: ' + insErr.message };
      
      return { ok: true, claim };
    } catch(e) {
      console.error('[LPR] submitTripClaim:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function submitSitzClaim(bookingId, notes) {
    try {
      const session = getSession();
      if (!session) return { ok: false, error: 'Nicht eingeloggt.' };
      
      const profileResp = await getMyProfile();
      if (!profileResp.ok) return { ok: false, error: 'Profil konnte nicht geladen werden.' };
      const gesperrt = pauschaleGesperrt(profileResp.profile);
      if (gesperrt) return { ok: false, error: gesperrt };
      if (!profileResp.profile.iban) return { ok: false, error: 'Bitte erst IBAN im Profil hinterlegen.' };
      
      const client = await sb();
      const { data: booking, error: bkErr } = await client
        .from('bookings')
        .select('*')
        .eq('id', bookingId)
        .maybeSingle();
      if (bkErr || !booking) return { ok: false, error: 'Buchung nicht gefunden.' };
      if (booking.volunteer_id !== session.id) return { ok: false, error: 'Diese Buchung gehört nicht dir.' };
      if (booking.status !== 'completed') return { ok: false, error: 'Buchung nicht abgeschlossen (Status: ' + booking.status + ').' };
      // Privatauftrag: Es gibt keinen Satz in der Datenbank, der Vorstand legt
      // den Betrag je Person fest. Ohne ihn wuerde calculatePay den Klinik-
      // satz der Schicht einsetzen.
      if (booking.kunde_id && booking.compensation_eur == null) {
        return { ok: false, error: 'Bei Privataufträgen legt der Vorstand den Betrag fest. Bitte im Vereinsbüro melden.' };
      }
      
      const { data: existingClaims } = await client
        .from('claims')
        .select('id, status')
        .eq('booking_id', bookingId);
      const blocking = (existingClaims || []).find(c => c.status !== 'rejected' && c.status !== 'draft');
      if (blocking) return { ok: false, error: 'Für diese Buchung existiert bereits ein Antrag (Status: ' + blocking.status + ').' };
      
      const calc = await calculatePay({
        activity: 'sitzwache',
        shift_type: booking.shift,
        role: 'ehrenamt',
        override_amount: booking.compensation_eur,
        date: booking.date
      });
      if (!calc.ok) return { ok: false, error: calc.error };
      
      const { data: claim, error: insErr } = await client
        .from('claims')
        .insert({
          user_id: session.id,
          source_type: 'sitzwache',
          booking_id: bookingId,
          amount: calc.total,
          amount_breakdown: calc.breakdown,
          period_start: booking.date,
          period_end: booking.date,
          status: 'submitted',
          notes: notes || null
        })
        .select()
        .single();
      if (insErr) return { ok: false, error: 'Antrag konnte nicht gespeichert werden: ' + insErr.message };
      
      return { ok: true, claim };
    } catch(e) {
      console.error('[LPR] submitSitzClaim:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function getMyProfile() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .select('id, email, full_name, phone, role, status, personalnummer, vereinsnummer, iban, iban_updated_at, pauschale_berechtigt')
        .eq('id', s.id)
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, profile: data };
    } catch(e) { console.error('[LPR] getMyProfile:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function updateMyIban(rawIban) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    // Normalisieren: Leerzeichen weg, uppercase
    const iban = (rawIban || '').replace(/\s+/g, '').toUpperCase();
    // Validierung: leer (zum Löschen) oder DE + 20 Ziffern
    if (iban !== '' && !/^DE[0-9]{20}$/.test(iban)) {
      return { ok: false, error: 'Bitte eine gültige deutsche IBAN angeben (DE + 20 Ziffern).' };
    }
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update({ iban: iban || null, iban_updated_at: new Date().toISOString() })
        .eq('id', s.id)
        .select('iban, iban_updated_at')
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, iban: data.iban, iban_updated_at: data.iban_updated_at };
    } catch(e) { console.error('[LPR] updateMyIban:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  // ───────────────────────────────────────────────────────
  // Präferenzen & Kliniken
  // ───────────────────────────────────────────────────────

  /**
   * Lädt die Klinik-Stammdaten (alle aktiven, sortiert).
   */
  async function listClinics() {
    try {
      const { data, error } = await (await sb())
        .from('clinics')
        .select('id, name, plz, city, sort_order')
        .eq('active', true)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      if (error) return { ok: false, error: error.message, clinics: [] };
      return { ok: true, clinics: data || [] };
    } catch(e) {
      console.error('[LPR] listClinics:', e);
      return { ok: false, error: 'Netzwerkfehler.', clinics: [] };
    }
  }

  // ── Klinik-Stammdaten (Vorstand) ──────────────────────────────────────────
  //
  // Ein clinics-Eintrag entstand bisher nur als Nebenwirkung: wenn der Vorstand
  // ein Klinikkonto freigab und dabei "neue ID anlegen" waehlte. Fuer eine
  // Praeferenz muss die Klinik aber im Katalog stehen — auch wenn sie nie ein
  // Konto hatte und nie eines haben wird.

  /** Alle Kliniken, auch die stillgelegten. Nur fuer den Vorstand sinnvoll. */
  async function listAllClinics() {
    try {
      const { data, error } = await (await sb())
        .from('clinics')
        .select('id, name, plz, city, sort_order, active, notification_cc')
        .order('active', { ascending: false })
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      if (error) return { ok: false, error: error.message, clinics: [] };
      return { ok: true, clinics: data || [] };
    } catch(e) {
      console.error('[LPR] listAllClinics:', e);
      return { ok: false, error: 'Netzwerkfehler.', clinics: [] };
    }
  }

  /**
   * Vorschlag fuer die ID aus dem Namen. Sie ist Text und taucht in
   * Praeferenzen und Verknuepfungen auf — sie soll lesbar sein, nicht zufaellig.
   */
  function clinicIdVorschlag(name) {
    return String(name || '')
      .toLowerCase()
      // Erst die deutschen Umlaute ausschreiben — sie werden zu zwei Buchstaben.
      .replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
      // Dann alle uebrigen Akzente abtrennen: é wird zu e, ñ zu n. Ohne diesen
      // Schritt verschwand der Buchstabe ganz — aus "Charité" wurde "charit".
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .replace(/[^a-z0-9]+/g,'-')
      // Erst kuerzen, dann Rand-Bindestriche abschneiden: Faellt die 40-Zeichen-
      // Grenze auf einen Trenner, blieb sonst eine ID, die auf "-" endet — die
      // Pruefregex liess das durch, und die Kennung ist danach nicht mehr aenderbar.
      .slice(0, 40)
      .replace(/^-+|-+$/g,'');
  }

  /** Anlegen oder aendern. Ohne vorhandene id wird angelegt. */
  async function saveClinic(k, istNeu) {
    const id   = String((k && k.id) || '').trim();
    const name = String((k && k.name) || '').trim();
    if (!id)   return { ok: false, error: 'Bitte eine Kennung angeben.' };
    if (!/^[a-z0-9-]+$/.test(id)) {
      return { ok: false, error: 'Die Kennung darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten.' };
    }
    if (name.length < 2) return { ok: false, error: 'Bitte den Namen der Klinik angeben.' };

    // Sammelpostfach der Klinik. Leer ist ausdruecklich erlaubt: nicht jede
    // Klinik hat eins, und ein Pflichtfeld waere hier eine erfundene Anforderung.
    // Mehrere Adressen durch Komma getrennt (JVK: Aufnahme + Dienstzuteilung);
    // notify_recipients zerlegt die Spalte an denselben Trennzeichen.
    const ccListe = String((k && k.notification_cc) || '').split(/[,;\s]+/).filter(Boolean);
    const ccFalsch = ccListe.find(a => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
    if (ccFalsch) {
      return { ok: false, error: 'Im Sammelpostfach ist „' + ccFalsch + '“ keine gültige E-Mail-Adresse.' };
    }
    const cc = ccListe.join(', ');

    const satz = {
      name:       name,
      plz:        String((k && k.plz) || '').trim() || null,
      city:       String((k && k.city) || '').trim() || null,
      sort_order: Number(k && k.sort_order) || 999,
      notification_cc: cc || null
    };
    try {
      const client = await sb();
      const { error } = istNeu
        ? await client.from('clinics').insert({ id, active: true, ...satz })
        : await client.from('clinics').update(satz).eq('id', id);
      if (error) {
        if (error.code === '23505') return { ok: false, error: 'Diese Kennung ist schon vergeben.' };
        return { ok: false, error: error.message };
      }
      return { ok: true, id };
    } catch(e) {
      console.error('[LPR] saveClinic:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Abteilung und Zustellwuensche eines Klinikkontos.
   *
   * WARUM DAS NOETIG IST: Ein Klinikkonto ist ein profiles-Satz mit einem
   * clinic_details daneben. Mehrere Abteilungsleitungen derselben Klinik sind
   * mehrere Konten mit demselben linked_clinic_id — welche Abteilung dahinter
   * steht, stand bisher nirgends. Ohne die Angabe bekaeme entweder jede
   * Abteilung alles oder nur die buchende Person etwas.
   *
   * notify_all_departments ist fuer die Pflegedienstleitung: sie will alles
   * sehen, nicht nur ihre eigene Station.
   */
  async function setClinicNotifySettings(accountId, opts) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur der Vorstand kann das ändern.' };
    }
    try {
      const { error } = await (await sb())
        .from('clinic_details')
        .update({
          department:             String((opts && opts.department) || '').trim() || null,
          notify_email:           !!(opts && opts.notify_email),
          notify_all_departments: !!(opts && opts.notify_all_departments)
        })
        .eq('id', accountId);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] setClinicNotifySettings:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Controlling-Zugang eines Klinikkontos setzen oder entziehen.
   *
   * WARUM EINE EIGENE FUNKTION UND NICHT IN setClinicNotifySettings():
   * Dort stehen Zustellwuensche — wer welche Mail bekommt. Hier steht ein
   * Zugriffsrecht: das Konto sieht die Summen des GANZEN Hauses. Beides in
   * einem Aufruf hiesse, dass jedes Speichern der Zustellung das Recht
   * mitschreibt; ein versehentlich gesetztes Haekchen fuehre bei der naechsten
   * Adressaenderung stillschweigend mit. Getrennte Knoepfe zwingen zu einer
   * eigenen Entscheidung — und nur diese Funktion braucht die Rueckprobe.
   *
   * RUECKPROBE: Auf clinic_details liegen Trigger, die unerlaubte Werte still
   * auf den alten Stand zuruecksetzen. PostgREST meldet dann kein Problem —
   * das Update lief ja durch, es hat nur nichts bewirkt. Wir lesen den Wert
   * deshalb zurueck, statt der ausbleibenden Fehlermeldung zu glauben.
   */
  async function setClinicControlling(accountId, wert) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur der Vorstand kann das ändern.' };
    }
    if (!accountId) return { ok: false, error: 'Kein Konto angegeben.' };
    const soll = !!wert;
    try {
      const client = await sb();
      const { error } = await client
        .from('clinic_details')
        .update({ controlling: soll })
        .eq('id', accountId);
      if (error) return { ok: false, error: error.message };

      const { data, error: leseFehler } = await client
        .from('clinic_details')
        .select('controlling')
        .eq('id', accountId)
        .maybeSingle();
      if (leseFehler) return { ok: false, error: leseFehler.message };
      if (!data) return { ok: false, error: 'Das Konto wurde nicht gefunden.' };
      if (!!data.controlling !== soll) {
        return { ok: false, error: 'Die Datenbank hat die Änderung nicht übernommen. Bitte an die Entwicklung melden.' };
      }
      return { ok: true, controlling: !!data.controlling };
    } catch(e) {
      console.error('[LPR] setClinicControlling:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Zustellstand der Benachrichtigungen zu einer Buchung.
   *
   * Liest die Sicht, nicht die Outbox: dort stehen Mailadressen aus vielen
   * Buchungen nebeneinander, und der Vorstand braucht nur die Frage
   * "ist es rausgegangen?".
   */
  async function getBookingNotifications(bookingIds) {
    if (!Array.isArray(bookingIds) || !bookingIds.length) return { ok: true, nach: {} };
    try {
      const { data, error } = await (await sb())
        .from('v_booking_notifications')
        .select('booking_id, event, recipient_role, status, error, sent_at')
        .in('booking_id', bookingIds);
      if (error) return { ok: false, error: error.message, nach: {} };
      const nach = {};
      (data || []).forEach(z => {
        const e = nach[z.booking_id] || (nach[z.booking_id] = { gesendet: 0, offen: 0, fehler: 0 });
        if (z.status === 'sent')        e.gesendet++;
        else if (z.status === 'failed') e.fehler++;
        else if (z.status === 'pending') e.offen++;
      });
      return { ok: true, nach };
    } catch(e) {
      console.error('[LPR] getBookingNotifications:', e);
      return { ok: false, error: 'Netzwerkfehler.', nach: {} };
    }
  }

  /**
   * Beide Ampeln in einem Aufruf.
   *
   * Ueber eine Funktion und nicht ueber die Sichten: die Sichten kommen an
   * bookings vorbei an der RLS (Eigentuemerrechte), deshalb haben sie kein
   * Leserecht fuer authenticated. Das Tor ist is_board() in kpi_ampeln.
   */
  async function getKpiAmpeln() {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    try {
      const { data, error } = await (await sb()).rpc('kpi_ampeln');
      if (error) return { ok: false, error: error.message };
      return { ok: true, ampeln: data || {} };
    } catch(e) {
      console.error('[LPR] getKpiAmpeln:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Zuverlaessigkeit je Person — die Detailliste hinter der Ampel. */
  async function getKpiPersonen() {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.', personen: [] };
    }
    try {
      const { data, error } = await (await sb()).rpc('kpi_personen');
      if (error) return { ok: false, error: error.message, personen: [] };
      return { ok: true, personen: data || [] };
    } catch(e) {
      console.error('[LPR] getKpiPersonen:', e);
      return { ok: false, error: 'Netzwerkfehler.', personen: [] };
    }
  }

  /**
   * Wer hat sich fuer welchen Tag und welche Schicht gemeldet?
   *
   * Die Tabelle availabilities liegt hinter "jede:r sieht nur sich selbst" —
   * an derselben Regel haengt die Klinik-Sicht, deshalb hier eine eigene
   * Funktion statt einer zusaetzlichen Policy.
   */
  async function getBoardMeldungen(von, bis) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur fuer den Vorstand.', meldungen: [] };
    }
    try {
      const { data, error } = await (await sb()).rpc('board_meldungen', {
        p_from: von || null,
        p_to:   bis || null
      });
      if (error) return { ok: false, error: error.message, meldungen: [] };
      return { ok: true, meldungen: data || [] };
    } catch(e) {
      console.error('[LPR] getBoardMeldungen:', e);
      return { ok: false, error: 'Netzwerkfehler.', meldungen: [] };
    }
  }

  /**
   * Dienstsperre setzen oder aufheben.
   *
   * NICHT profiles.status: das steuert die Anmeldung. Wer gesperrt ist, soll
   * sich weiter anmelden und seine bereits zugesagten Dienste sehen koennen —
   * er bekommt nur keine neuen mehr zugeteilt.
   */
  async function setDienstsperre(volunteerId, gesperrt, grund) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    try {
      const { error } = await (await sb()).rpc('set_dienstsperre', {
        p_volunteer: volunteerId, p_gesperrt: !!gesperrt, p_grund: (grund || null)
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] setDienstsperre:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Schwellenwerte lesen und schreiben — ohne Deploy aenderbar. */
  async function getAppSettings(praefix) {
    try {
      let q = (await sb()).from('app_settings').select('key, value, beschreibung').order('key');
      if (praefix) q = q.like('key', praefix + '%');
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, settings: [] };
      return { ok: true, settings: data || [] };
    } catch(e) {
      console.error('[LPR] getAppSettings:', e);
      return { ok: false, error: 'Netzwerkfehler.', settings: [] };
    }
  }

  async function setAppSetting(key, wert) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    const zahl = Number(String(wert).replace(',', '.'));
    if (!Number.isFinite(zahl)) return { ok: false, error: 'Bitte eine Zahl angeben.' };
    try {
      const { error } = await (await sb()).from('app_settings')
        .update({ value: zahl, updated_at: new Date().toISOString(), updated_by: s.id })
        .eq('key', key);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] setAppSetting:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Interessent als uebernommen markieren.
   *
   * WAS DAS NICHT TUT: ein Auth-Konto anlegen. Das geht nur mit dem
   * Service-Role-Key, also aus einer Edge Function — aus dem Browser heraus
   * nicht, und ein halbes Konto ohne Anmeldung waere schlimmer als keins.
   * Der Einladungsweg bleibt der bestehende; das Compliance-Gate greift danach
   * unveraendert.
   */
  /**
   * VORSTAND: Nach dem Kennenlernen ins Portal einladen. Die Function
   * ehrenamt-einladen legt das Konto an (oder nimmt das vorhandene),
   * vermerkt das Kennenlernen im Onboarding (keine Freigabe — freigeschaltet
   * wird erst mit onboarding_abschliessen) und schickt der Person einen Link,
   * mit dem sie nur noch ihr Passwort vergibt. Erneut aufrufen verschickt
   * einen frischen Link.
   */
  async function interessentEinladen(id) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    try {
      const { data, error } = await (await sb())
        .functions.invoke('ehrenamt-einladen', { body: { id } });
      if (error) {
        // Bei 4xx/5xx liefert supabase-js nur eine allgemeine Meldung; die
        // eigentliche steht im Antwortkoerper der Function.
        let text = error.message;
        try { const j = await error.context.json(); if (j && j.fehler) text = j.fehler; } catch(_) {}
        return { ok: false, error: text };
      }
      if (data && data.ok === false) return { ok: false, error: data.fehler || 'Einladung fehlgeschlagen.' };
      return { ok: true, neuesKonto: !!(data && data.neuesKonto), email: data && data.email };
    } catch(e) {
      console.error('[LPR] interessentEinladen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function interessentUebernehmen(id, notiz) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    try {
      const { data, error } = await (await sb())
        .rpc('interessent_uebernehmen', { p_id: id, p_notiz: (notiz || null) });
      if (error) return { ok: false, error: error.message };
      return { ok: true, interessent: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] interessentUebernehmen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Welcher Kanal bringt Menschen, die am Ende wirklich Dienst tun?
   *
   * Die zweite Zahl entscheidet, nicht die erste: ein Kanal mit acht Meldungen
   * und null Uebernahmen ist schlechter als einer mit zwei und zwei.
   */
  async function getEhrenamtQuellen() {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.', quellen: [] };
    }
    try {
      const { data, error } = await (await sb()).rpc('ehrenamt_quellen');
      if (error) return { ok: false, error: error.message, quellen: [] };
      return { ok: true, quellen: data || [] };
    } catch(e) {
      console.error('[LPR] getEhrenamtQuellen:', e);
      return { ok: false, error: 'Netzwerkfehler.', quellen: [] };
    }
  }

  /** Eigener Einladungslink. Der Code entsteht beim ersten Abruf. */
  async function meinEinladungslink() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const { data, error } = await (await sb()).rpc('mein_ref_code');
      if (error) return { ok: false, error: error.message };
      const code = Array.isArray(data) ? data[0] : data;
      return {
        ok: true, code: code,
        link: 'https://lebenpflegenreisen.de/ehrenamt-sitzwache?ref=' + encodeURIComponent(code)
      };
    } catch(e) {
      console.error('[LPR] meinEinladungslink:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Stilllegen oder wieder aufnehmen. listClinics zeigt nur aktive. */
  async function setClinicActive(id, active) {
    try {
      const { error } = await (await sb())
        .from('clinics').update({ active: !!active }).eq('id', id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] setClinicActive:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Was haengt an dieser Klinik?
   *
   * DAS IST DER GRUND, WARUM NICHT EINFACH GELOESCHT WIRD. Die Fremdschluessel
   * verhalten sich unterschiedlich: billing_recipients und unstaffed_requests
   * blockieren ein Loeschen, clinic_details wird auf NULL gesetzt (das Konto
   * bliebe stehen und zeigte ins Leere) — und clinic_preferences haengt an
   * CASCADE. Ein Loeschversuch wuerde dort also NICHT scheitern, sondern die
   * Praeferenzen aller Mitarbeitenden stillschweigend mitnehmen. Genau die
   * Daten, wegen derer man den Katalog ueberhaupt pflegt.
   *
   * Ein Fehler beim Zaehlen gilt als "in Gebrauch". Lieber einmal zu viel
   * stillgelegt als einmal zu viel geloescht.
   */
  async function clinicUsage(id) {
    const tabellen = [
      ['clinic_preferences', 'clinic_id', 'Präferenzen'],
      ['clinic_details',     'linked_clinic_id', 'verknüpfte Konten'],
      ['billing_recipients', 'clinic_id', 'Rechnungsempfänger'],
      ['unstaffed_requests', 'clinic_id', 'offene Anfragen']
    ];
    const teile = [];
    let unklar = false;
    try {
      const client = await sb();
      for (const [tabelle, spalte, bezeichnung] of tabellen) {
        const { count, error } = await client
          .from(tabelle).select('*', { count: 'exact', head: true }).eq(spalte, id);
        if (error) { unklar = true; continue; }
        if (count > 0) teile.push(count + ' ' + bezeichnung);
      }
      return { ok: true, inGebrauch: teile.length > 0 || unklar, teile, unklar };
    } catch(e) {
      console.error('[LPR] clinicUsage:', e);
      return { ok: false, error: 'Netzwerkfehler.', inGebrauch: true, teile: [], unklar: true };
    }
  }

  /**
   * Loescht nur, wenn nichts daran haengt. Sonst wird stillgelegt und gesagt,
   * woran es lag — statt still Geschichte zu zerreissen.
   */
  async function deleteClinic(id) {
    const nutzung = await clinicUsage(id);
    if (nutzung.inGebrauch) {
      const still = await setClinicActive(id, false);
      if (!still.ok) return still;
      return {
        ok: true,
        geloescht: false,
        grund: nutzung.unklar
          ? 'Es liess sich nicht sicher feststellen, was an dieser Klinik haengt.'
          : 'Daran hängen noch: ' + nutzung.teile.join(', ') + '.'
      };
    }
    try {
      const { error } = await (await sb()).from('clinics').delete().eq('id', id);
      if (error) return { ok: false, error: error.message };
      return { ok: true, geloescht: true };
    } catch(e) {
      console.error('[LPR] deleteClinic:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Lädt das vollständige Präferenz-Bündel des aktuellen Users:
   * - profile-Felder (qualifications, activity_types, preferred_shifts, home_plz, max_km)
   * - clinic_preferences (Map clinic_id → 'pref'|'neutral'|'avoid')
   */
  async function getMyPreferences() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const client = await sb();
      const [profileRes, prefsRes] = await Promise.all([
        client.from('profiles')
          .select('qualifications, activity_types, preferred_shifts, home_plz, max_km')
          .eq('id', s.id)
          .single(),
        client.from('clinic_preferences')
          .select('clinic_id, preference')
          .eq('user_id', s.id)
      ]);
      if (profileRes.error) return { ok: false, error: profileRes.error.message };
      if (prefsRes.error)   return { ok: false, error: prefsRes.error.message };

      const clinicPrefs = {};
      (prefsRes.data || []).forEach(r => { clinicPrefs[r.clinic_id] = r.preference; });

      return {
        ok: true,
        preferences: {
          qualifications:   profileRes.data.qualifications   || [],
          activityTypes:    profileRes.data.activity_types   || [],
          preferredShifts:  profileRes.data.preferred_shifts || [],
          homePlz:          profileRes.data.home_plz || '',
          maxKm:            profileRes.data.max_km != null ? String(profileRes.data.max_km) : '',
          clinicPrefs
        }
      };
    } catch(e) {
      console.error('[LPR] getMyPreferences:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Speichert die WEICHEN Präferenzen (Schichten, PLZ, Max-KM).
   * Qualifikationen + Tätigkeiten kann der User NICHT selbst ändern — nur Vorstand.
   */
  async function updateMySoftPreferences(payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Keine Daten übergeben.' };

    // Schichten: nur erlaubte Werte
    const ALLOWED_SHIFTS = ['frueh','spaet','nacht'];
    let preferred_shifts = Array.isArray(payload.preferredShifts)
      ? payload.preferredShifts.filter(x => ALLOWED_SHIFTS.includes(x))
      : null;
    if (preferred_shifts && preferred_shifts.length === 0) {
      // Niemand sollte ALLE Schichten abwählen — sonst sieht er nichts mehr.
      // Wir erlauben es trotzdem, geben aber Hinweis im UI.
    }

    // PLZ: 5 Ziffern oder leer
    const plzRaw = (payload.homePlz || '').trim();
    if (plzRaw !== '' && !/^\d{5}$/.test(plzRaw)) {
      return { ok: false, error: 'PLZ muss aus 5 Ziffern bestehen oder leer sein.' };
    }

    // max_km: positive Zahl oder leer
    let max_km = null;
    if (payload.maxKm !== '' && payload.maxKm != null) {
      const n = parseInt(payload.maxKm, 10);
      if (!Number.isFinite(n) || n < 1 || n > 500) {
        return { ok: false, error: 'Max. Anfahrt muss zwischen 1 und 500 km liegen.' };
      }
      max_km = n;
    }

    const patch = {
      home_plz: plzRaw || null,
      max_km
    };
    if (preferred_shifts !== null) patch.preferred_shifts = preferred_shifts;

    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update(patch)
        .eq('id', s.id)
        .select('preferred_shifts, home_plz, max_km')
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, profile: data };
    } catch(e) {
      console.error('[LPR] updateMySoftPreferences:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Setzt die Präferenz für eine einzelne Klinik (upsert).
   * value: 'pref' | 'neutral' | 'avoid'
   * Bei 'neutral' wird der Eintrag gelöscht (Default).
   */
  async function setClinicPreference(clinicId, value) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!clinicId) return { ok: false, error: 'Keine Klinik-ID.' };
    if (!['pref','neutral','avoid'].includes(value)) {
      return { ok: false, error: 'Ungültiger Wert.' };
    }
    try {
      const client = await sb();
      if (value === 'neutral') {
        // Eintrag löschen — neutral ist der implizite Default
        const { error } = await client
          .from('clinic_preferences')
          .delete()
          .eq('user_id', s.id)
          .eq('clinic_id', clinicId);
        if (error) return { ok: false, error: error.message };
        return { ok: true, preference: 'neutral' };
      } else {
        // Upsert: bei Konflikt (PK user_id+clinic_id) Update
        const { error } = await client
          .from('clinic_preferences')
          .upsert({
            user_id:    s.id,
            clinic_id:  clinicId,
            preference: value
          }, { onConflict: 'user_id,clinic_id' });
        if (error) return { ok: false, error: error.message };
        return { ok: true, preference: value };
      }
    } catch(e) {
      console.error('[LPR] setClinicPreference:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND-FUNKTION: Setzt die HARTEN Präferenzen eines Users
   * (Qualifikationen + Tätigkeiten). Nur durch Board-Rolle aufrufbar.
   * Wird von admin-mitwirkende.html benutzt.
   */
  async function setUserHardPreferences(userId, payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann diese Werte ändern.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };

    const patch = {};
    if (Array.isArray(payload.qualifications)) {
      patch.qualifications = payload.qualifications.filter(x => typeof x === 'string');
    }
    if (Array.isArray(payload.activityTypes)) {
      patch.activity_types = payload.activityTypes.filter(x => typeof x === 'string');
    }
    if (Object.keys(patch).length === 0) {
      return { ok: false, error: 'Nichts zu speichern.' };
    }

    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update(patch)
        .eq('id', userId)
        .select('qualifications, activity_types')
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, profile: data };
    } catch(e) {
      console.error('[LPR] setUserHardPreferences:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Stuft eine Person auf T1 oder T2 ein.
   *
   * T1 = mindestens einjaehrige Ausbildung in der Pflege. Fuer uns aendert das
   * NICHTS an Preis oder Auszahlung. Sana rechnet T1-Dienste ueber die DSA
   * gegen das Pflegebudget ab, T2-Dienste nicht.
   *
   * Die Rollenpruefung hier ist Bequemlichkeit, nicht Sicherheit: Der Riegel
   * ist der Trigger a_profiles_spaltenschutz in der Datenbank. Wer diese Zeile
   * entfernt, macht nichts auf — wer sich auf sie verlaesst, hat den Trigger
   * nicht verstanden.
   */
  /**
   * Erlaubte Werte fuer den Masernnachweis. Muss mit dem CHECK
   * profiles_masern_status_check in Migration AH uebereinstimmen.
   */
  const MASERN_STATUS = ['offen', 'liegt_vor', 'nicht_erforderlich', 'kontraindikation'];

  const MASERN_TEXT = {
    offen:              'offen',
    liegt_vor:          'Nachweis liegt vor',
    nicht_erforderlich: 'nicht erforderlich (vor 1971 geboren)',
    kontraindikation:   'aerztliche Kontraindikation'
  };

  /**
   * Setzt den Masernnachweis einer Person.
   *
   * § 20 Abs. 8 Satz 1 Nr. 3 IfSG verlangt den Nachweis von allen, die in
   * einem Krankenhaus taetig sind und nach dem 31.12.1970 geboren wurden —
   * ehrenamtlich wie angestellt. Nach § 20 Abs. 9 Satz 1 muss er VOR Beginn
   * der Taetigkeit vorliegen.
   *
   * Gespeichert wird nur das Ergebnis der Sichtpruefung, kein Geburtsdatum,
   * kein Impfdatum, kein Dokument.
   *
   * Die Rollenpruefung hier ist Bequemlichkeit, nicht Sicherheit: Der Riegel
   * ist der Trigger b_profiles_masern_schutz in der Datenbank.
   */
  /**
   * Liest den eigenen Masernnachweis. Fuer mein-compliance.html.
   *
   * Eigene Abfrage statt Sitzungszwischenspeicher: Der Vorstand setzt den
   * Status waehrend die Person angemeldet ist, und eine veraltete Anzeige
   * waere hier schlimmer als eine Abfrage mehr.
   */
  async function getMyMasern() {
    const s = getSession();
    if (!s || !s.id) return { ok: false, error: 'Nicht angemeldet.' };
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .select('masern_status, masern_geprueft_am')
        .eq('id', s.id)
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, status: data.masern_status || 'offen', geprueftAm: data.masern_geprueft_am };
    } catch (e) {
      console.error('[LPR] getMyMasern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function setUserMasern(userId, status) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur der Vorstand kann den Masernnachweis setzen.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };
    if (MASERN_STATUS.indexOf(status) === -1) {
      return { ok: false, error: 'Unbekannter Status fuer den Masernnachweis.' };
    }
    const gesetzt = status === 'offen';
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update({
          masern_status:       status,
          // Bei 'offen' wird die Pruefspur geloescht: Es gibt nichts, was
          // jemand gesehen haette. Sonst bliebe ein Datum stehen, das eine
          // Pruefung behauptet, die es nicht gibt.
          masern_geprueft_am:  gesetzt ? null : new Date().toISOString().slice(0, 10),
          masern_geprueft_von: gesetzt ? null : s.id
        })
        .eq('id', userId)
        .select('id, masern_status, masern_geprueft_am, masern_geprueft_von')
        .single();
      if (error) return { ok: false, error: error.message };
      // Zurueckgelesen statt angenommen: Der Trigger setzt einen nicht
      // erlaubten Wert still zurueck und meldet trotzdem eine betroffene
      // Zeile. Ohne diese Pruefung zeigt die Oberflaeche Erfolg, wo nichts
      // passiert ist.
      if (data.masern_status !== status) {
        return { ok: false, error: 'Der Masernnachweis wurde nicht uebernommen. Bitte den Vorstand informieren.' };
      }
      return { ok: true, masernStatus: data.masern_status,
               geprueftAm: data.masern_geprueft_am, geprueftVon: data.masern_geprueft_von };
    } catch (e) {
      console.error('[LPR] setUserMasern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Vorstand traegt die IBAN eines Mitglieds ein, z.B. wenn sie per Mail oder
  // Telefon kommt. Gleiche Form wie updateMyIban (leer = loeschen), dazu die
  // Pruefziffer nach ISO 13616 – ein Zahlendreher landet sonst erst bei der
  // Bank als Fehlbuchung.
  async function setUserIban(userId, rawIban) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur der Vorstand kann die IBAN ändern.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };
    const iban = (rawIban || '').replace(/\s+/g, '').toUpperCase();
    if (iban !== '' && !/^DE[0-9]{20}$/.test(iban)) {
      return { ok: false, error: 'Bitte eine gültige deutsche IBAN angeben (DE + 20 Ziffern).' };
    }
    if (iban !== '') {
      const ziffern = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
      let rest = 0;
      for (const z of ziffern) rest = (rest * 10 + Number(z)) % 97;
      if (rest !== 1) return { ok: false, error: 'Die Prüfziffer der IBAN stimmt nicht. Bitte auf Zahlendreher prüfen.' };
    }
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update({ iban: iban || null, iban_updated_at: new Date().toISOString() })
        .eq('id', userId)
        .select('iban, iban_updated_at')
        .single();
      if (error) return { ok: false, error: error.message };
      // Zurueckgelesen wie beim Tarif: der Spaltenschutz setzt Unerlaubtes
      // still zurueck.
      if ((data.iban || '') !== iban) {
        return { ok: false, error: 'Die IBAN wurde nicht übernommen.' };
      }
      return { ok: true, iban: data.iban, iban_updated_at: data.iban_updated_at };
    } catch (e) {
      console.error('[LPR] setUserIban:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function setUserTarif(userId, tarif) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur der Vorstand kann den Tarif ändern.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };
    if (tarif !== 'T1' && tarif !== 'T2') {
      return { ok: false, error: 'Tarif muss T1 oder T2 sein.' };
    }
    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update({ tarif })
        .eq('id', userId)
        .select('id, tarif')
        .single();
      if (error) return { ok: false, error: error.message };
      // Zurueckgelesen statt angenommen: Der Spaltenschutz setzt einen nicht
      // erlaubten Wert still auf den alten zurueck und meldet trotzdem eine
      // betroffene Zeile. Ohne diese Pruefung wuerde die Oberflaeche Erfolg
      // zeigen, wo nichts passiert ist.
      if (data.tarif !== tarif) {
        return { ok: false, error: 'Der Tarif wurde nicht übernommen. Bitte den Vorstand informieren.' };
      }
      return { ok: true, tarif: data.tarif };
    } catch (e) {
      console.error('[LPR] setUserTarif:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND-FUNKTION: Lädt das vollständige Präferenz-Bündel eines anderen Users.
   * Gleiches Format wie getMyPreferences().
   */
  async function getUserPreferences(userId) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur Vorstand.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };
    try {
      const client = await sb();
      const [profileRes, prefsRes] = await Promise.all([
        client.from('profiles')
          .select('qualifications, activity_types, preferred_shifts, home_plz, max_km, tarif, masern_status, masern_geprueft_am, iban, iban_updated_at')
          .eq('id', userId)
          .single(),
        client.from('clinic_preferences')
          .select('clinic_id, preference')
          .eq('user_id', userId)
      ]);
      if (profileRes.error) return { ok: false, error: profileRes.error.message };
      if (prefsRes.error)   return { ok: false, error: prefsRes.error.message };

      const clinicPrefs = {};
      (prefsRes.data || []).forEach(r => { clinicPrefs[r.clinic_id] = r.preference; });

      return {
        ok: true,
        preferences: {
          qualifications:   profileRes.data.qualifications   || [],
          activityTypes:    profileRes.data.activity_types   || [],
          preferredShifts:  profileRes.data.preferred_shifts || [],
          homePlz:          profileRes.data.home_plz || '',
          maxKm:            profileRes.data.max_km != null ? String(profileRes.data.max_km) : '',
          // Ohne Einstufung gilt T2. Das ist auch der Default der Spalte —
          // T1 steht nur da, wo jemand den Nachweis gesehen hat.
          tarif:            profileRes.data.tarif === 'T1' ? 'T1' : 'T2',
          // Masernnachweis. Muss HIER mitgeliefert werden: Die Profilkarte in
          // admin-mitwirkende.html wird aus diesem Objekt befuellt, nicht aus
          // listUsersByStatus. Am 19.09.2026 stand deshalb in der Karte
          // "Fehlt", waehrend die Liste daneben "✓ Masern" zeigte.
          masernStatus:     profileRes.data.masern_status || 'offen',
          masernGeprueftAm: profileRes.data.masern_geprueft_am || null,
          iban:             profileRes.data.iban || '',
          ibanUpdatedAt:    profileRes.data.iban_updated_at || null,
          clinicPrefs
        }
      };
    } catch(e) {
      console.error('[LPR] getUserPreferences:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND-FUNKTION: Setzt die WEICHEN Präferenzen eines anderen Users.
   * Gleiche Validierung wie updateMySoftPreferences.
   */
  async function setUserSoftPreferences(userId, payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur Vorstand.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Keine Daten übergeben.' };

    const ALLOWED_SHIFTS = ['frueh','spaet','nacht'];
    let preferred_shifts = Array.isArray(payload.preferredShifts)
      ? payload.preferredShifts.filter(x => ALLOWED_SHIFTS.includes(x))
      : null;

    const plzRaw = (payload.homePlz || '').trim();
    if (plzRaw !== '' && !/^\d{5}$/.test(plzRaw)) {
      return { ok: false, error: 'PLZ muss aus 5 Ziffern bestehen oder leer sein.' };
    }

    let max_km = null;
    if (payload.maxKm !== '' && payload.maxKm != null) {
      const n = parseInt(payload.maxKm, 10);
      if (!Number.isFinite(n) || n < 1 || n > 500) {
        return { ok: false, error: 'Max. Anfahrt muss zwischen 1 und 500 km liegen.' };
      }
      max_km = n;
    }

    const patch = {
      home_plz: plzRaw || null,
      max_km
    };
    if (preferred_shifts !== null) patch.preferred_shifts = preferred_shifts;

    try {
      const { data, error } = await (await sb())
        .from('profiles')
        .update(patch)
        .eq('id', userId)
        .select('preferred_shifts, home_plz, max_km')
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, profile: data };
    } catch(e) {
      console.error('[LPR] setUserSoftPreferences:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND-FUNKTION: Setzt eine einzelne Klinik-Präferenz für einen anderen User.
   * RLS für clinic_preferences erlaubt Vorstand das Schreiben über die "cp_admin_all"-Policy.
   * Falls die fehlt, muss sie ergänzt werden — siehe Migration unten.
   */
  async function setUserClinicPreference(userId, clinicId, value) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur Vorstand.' };
    }
    if (!userId) return { ok: false, error: 'Keine User-ID.' };
    if (!clinicId) return { ok: false, error: 'Keine Klinik-ID.' };
    if (!['pref','neutral','avoid'].includes(value)) {
      return { ok: false, error: 'Ungültiger Wert.' };
    }
    try {
      const client = await sb();
      if (value === 'neutral') {
        const { error } = await client
          .from('clinic_preferences')
          .delete()
          .eq('user_id', userId)
          .eq('clinic_id', clinicId);
        if (error) return { ok: false, error: error.message };
        return { ok: true, preference: 'neutral' };
      } else {
        const { error } = await client
          .from('clinic_preferences')
          .upsert({
            user_id:    userId,
            clinic_id:  clinicId,
            preference: value
          }, { onConflict: 'user_id,clinic_id' });
        if (error) return { ok: false, error: error.message };
        return { ok: true, preference: value };
      }
    } catch(e) {
      console.error('[LPR] setUserClinicPreference:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ───────────────────────────────────────────────────────
  // Klinik-Self-Service (Etappe 1)
  // Onboarding: Klinik registriert sich → kliniken.html zeigt Onboarding-Form
  // → status=pending → Vorstand prüft → approve(linked_clinic_id) | reject
  // ───────────────────────────────────────────────────────

  /**
   * Eigene Klinik-Daten lesen.
   * Returns: { ok, details: {...} | null }
   * details=null wenn noch nicht onboarded → Frontend zeigt Onboarding-Form.
   */
  async function getMyClinic() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'klinik') return { ok: false, error: 'Nur für Klinik-Konten.' };

    try {
      const client = await sb();
      const { data, error } = await client
        .from('clinic_details')
        // controlling faehrt hier mit, statt in einer eigenen Abfrage: Menue
        // und Auswertungsseite brauchen das Kennzeichen, und der Satz wird
        // ohnehin geladen. Eine zweite Abfrage waere ein zweiter Weg zur
        // selben Wahrheit — und einer mehr, der auseinanderlaufen kann.
        .select('id, clinic_name, address, postal_code, city, contact_person, phone, status, linked_clinic_id, rejection_reason, controlling, created_at, approved_at')
        .eq('id', s.id)
        .maybeSingle();
      if (error) return { ok: false, error: error.message };
      return { ok: true, details: data || null };
    } catch(e) {
      console.error('[LPR] getMyClinic:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Fasst die Zeilen der Datenbank je Station zusammen und bildet die Summe.
   *
   * Seit Migration BB (19.10.2026) gibt es keine Abteilungsebene mehr: Die
   * Abteilung kam vom buchenden Konto, und bei telefonischen Buchungen waehlt
   * der Vorstand das Konto nach der Ansprechpartnerin — die Zuordnung stimmte
   * deshalb nicht (Rueckmeldung Sana-Controlling). Die Datenbank liefert eine
   * Zeile je Station mit vereinheitlichter Schreibweise.
   *
   * WARUM trotzdem zusammengefasst: Solange noch die alte Datenbankfunktion
   * laeuft, kommt dieselbe Station mehrfach (je Abteilung). Hier wird sie zu
   * einer Zeile, und die Gesamtsumme entsteht aus genau den Zeilen darunter.
   */
  function gruppiereAuswertungNachStation(zeilen) {
    const nachStation = new Map();
    for (const z of (zeilen || [])) {
      const name = String(z.station ?? '').trim() || 'ohne Angabe';
      let st = nachStation.get(name);
      if (!st) {
        st = { station: name, dienste: 0, diensteT1: 0, diensteT2: 0, kostenCent: 0 };
        nachStation.set(name, st);
      }
      st.dienste += Number(z.dienste) || 0;
      st.diensteT1 += Number(z.dienste_t1) || 0;
      st.diensteT2 += Number(z.dienste_t2) || 0;
      st.kostenCent += Number(z.kosten_cent) || 0;
    }
    // "ohne Angabe" immer zuletzt, sonst nach Diensten absteigend.
    const stationen = Array.from(nachStation.values()).sort((x, y) =>
      ((x.station === 'ohne Angabe') - (y.station === 'ohne Angabe'))
      || (y.dienste - x.dienste) || x.station.localeCompare(y.station, 'de'));
    const gesamt = stationen.reduce((g, a) => ({
      dienste: g.dienste + a.dienste,
      diensteT1: g.diensteT1 + a.diensteT1,
      diensteT2: g.diensteT2 + a.diensteT2,
      kostenCent: g.kostenCent + a.kostenCent,
    }), { dienste: 0, diensteT1: 0, diensteT2: 0, kostenCent: 0 });
    return { stationen, gesamt };
  }

  /**
   * Auswertung fuer das Controlling eines Krankenhauses: je Station die Zahl
   * der geleisteten Dienste, aufgeteilt nach Tarif, und die Kosten.
   *
   * Die Zugangspruefung steckt in der Datenbankfunktion, nicht hier: Sie ist
   * security definer, RLS greift dort also nicht, und ein Riegel im Browser
   * waere ohnehin keiner.
   */
  async function getSitzwachenAuswertung(von, bis) {
    if (!von || !bis) return { ok: false, error: 'Bitte einen Zeitraum wählen.' };
    try {
      const { data, error } = await (await sb())
        .rpc('sitzwachen_auswertung', { p_von: von, p_bis: bis });
      if (error) {
        // Die Meldung der Datenbank ist englisch bzw. technisch. Der einzige
        // Fall, den eine Nutzerin sinnvoll deuten kann, ist der fehlende
        // Zugang — alles andere ist ein Fehler, kein Bedienhinweis.
        if ((error.message || '').includes('Kein Controlling-Zugang')) {
          return { ok: false, error: 'Dieses Konto hat keinen Controlling-Zugang.' };
        }
        console.error('[LPR] getSitzwachenAuswertung:', error);
        return { ok: false, error: 'Die Auswertung konnte nicht geladen werden.' };
      }
      const zeilen = data || [];
      const { stationen, gesamt } = gruppiereAuswertungNachStation(zeilen);
      return {
        ok: true,
        zeilen,     // die rohen Zeilen, unveraendert
        stationen,  // je Station eine Zeile
        gesamt,     // Summe ueber die Stationen
        preisCent: zeilen.length ? Number(zeilen[0].preis_cent) : null,
      };
    } catch (e) {
      console.error('[LPR] getSitzwachenAuswertung:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Eigene Klinik-Daten beim Onboarding einreichen oder eigene Stammdaten korrigieren.
   * Wird zweimal genutzt:
   *   - Onboarding: Erster Insert (status default 'pending')
   *   - Self-Update: Klinik korrigiert eigene Daten (Adresse, Telefon)
   *     → status/linked_clinic_id/approved_* sind via Trigger geschützt
   */
  async function submitMyClinic(payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'klinik') return { ok: false, error: 'Nur für Klinik-Konten.' };

    const clinic_name = (payload.clinicName || '').trim();
    if (clinic_name.length < 2) return { ok: false, error: 'Bitte den Klinik-Namen angeben.' };

    const phone = (payload.phone || '').trim();
    if (phone.length < 4) return { ok: false, error: 'Bitte eine Telefonnummer angeben.' };

    const contact_person = (payload.contactPerson || '').trim();
    if (contact_person.length < 2) return { ok: false, error: 'Bitte einen Ansprechpartner angeben.' };

    const postal_code = (payload.postalCode || '').trim();
    if (postal_code !== '' && !/^\d{5}$/.test(postal_code)) {
      return { ok: false, error: 'PLZ muss aus 5 Ziffern bestehen oder leer sein.' };
    }

    const row = {
      id:               s.id,
      clinic_name,
      address:          (payload.address || '').trim() || null,
      postal_code:      postal_code || null,
      city:             (payload.city || '').trim() || null,
      contact_person,
      phone
    };

    try {
      const client = await sb();

      // Vor dem Upsert prüfen: Gibt es bereits einen Eintrag, und ist er 'rejected'?
      // Falls ja, setzen wir bei diesem erneuten Einreichen explizit status='pending'
      // und löschen die alte Begründung — die Klinik kommt dann wieder in die
      // Pending-Queue für die erneute Vorstandsprüfung.
      const { data: existing } = await client
        .from('clinic_details')
        .select('status')
        .eq('id', s.id)
        .maybeSingle();

      if (existing && existing.status === 'rejected') {
        row.status = 'pending';
        row.rejection_reason = null;
      }

      // Upsert: Beim ersten Mal Insert (status default 'pending'),
      // danach Update. Bei rejected→pending wird der Status explizit
      // mitgesendet (siehe oben). Bei pending/approved schützt der DB-Trigger
      // den Status — die Klinik kann also nicht selbst auf 'approved' wechseln.
      const { data, error } = await client
        .from('clinic_details')
        .upsert(row, { onConflict: 'id' })
        .select('id, clinic_name, status, address, postal_code, city, contact_person, phone, rejection_reason')
        .single();
      if (error) return { ok: false, error: error.message };

      // Konsistenz: Bei rejected→pending auch profiles.status zurücksetzen,
      // damit die Klinik wieder als pending sichtbar ist.
      if (existing && existing.status === 'rejected') {
        await client.from('profiles').update({ status: 'pending' }).eq('id', s.id);
      }

      return { ok: true, details: data };
    } catch(e) {
      console.error('[LPR] submitMyClinic:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Liste aller Kliniken nach Status (pending/approved/rejected).
   * Returns: { ok, clinics: [{...}] } — angereichert mit profiles.email
   */
  async function listClinicsByStatus(status) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann diese Liste sehen.' };
    }
    if (!['pending', 'approved', 'rejected'].includes(status)) {
      return { ok: false, error: 'Ungültiger Status-Filter.' };
    }

    try {
      const client = await sb();
      const { data, error } = await client
        .from('clinic_details')
        .select(`
          id, clinic_name, address, postal_code, city, contact_person, phone,
          status, linked_clinic_id, rejection_reason,
          department, notify_email, notify_all_departments, controlling,
          created_at, approved_at, approved_by,
          profiles:profiles!clinic_details_id_fkey(email, full_name)
        `)
        .eq('status', status)
        .order('created_at', { ascending: status === 'pending' });
      if (error) return { ok: false, error: error.message };
      const clinics = (data || []).map(c => ({
        ...c,
        email:           c.profiles?.email || '',
        registered_name: c.profiles?.full_name || '',
        profiles:        undefined
      }));
      return { ok: true, clinics };
    } catch(e) {
      console.error('[LPR] listClinicsByStatus:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Klinik-Anmeldung freigeben.
   * Zwei Wege:
   *   - Existierender clinics-Eintrag: linkedClinicId mitgeben
   *   - Neuer Stammdaten-Eintrag: createNewClinicId mitgeben (text-Slug),
   *     wird automatisch in clinics angelegt aus den clinic_details-Daten.
   */
  async function approveClinic(clinicAccountId, opts) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann freigeben.' };
    }
    if (!clinicAccountId) return { ok: false, error: 'Keine Klinik-ID übergeben.' };

    let linkedId = (opts?.linkedClinicId || '').trim();
    const createNewId = (opts?.createNewClinicId || '').trim();

    if (!linkedId && !createNewId) {
      return { ok: false, error: 'Entweder bestehende Klinik wählen oder neue ID angeben.' };
    }

    try {
      const client = await sb();

      // Wenn neue Stammdaten angelegt werden sollen
      if (createNewId) {
        if (!/^[a-z0-9-]{3,40}$/.test(createNewId)) {
          return { ok: false, error: 'Neue Klinik-ID nur Kleinbuchstaben, Ziffern und Bindestriche, 3–40 Zeichen.' };
        }

        // Erst clinic_details lesen, um die Daten zu kennen
        const { data: cd, error: cdErr } = await client
          .from('clinic_details')
          .select('clinic_name, postal_code, city')
          .eq('id', clinicAccountId)
          .single();
        if (cdErr) return { ok: false, error: cdErr.message };

        // Neuen clinics-Eintrag anlegen
        const { error: insErr } = await client
          .from('clinics')
          .insert({
            id:         createNewId,
            name:       cd.clinic_name,
            plz:        cd.postal_code,
            city:       cd.city,
            active:     true,
            sort_order: 999
          });
        if (insErr) {
          if (insErr.code === '23505') {
            return { ok: false, error: 'Klinik-ID bereits vergeben. Bitte andere wählen.' };
          }
          return { ok: false, error: insErr.message };
        }
        linkedId = createNewId;
      } else {
        // Existenz pruefen
        const { data: existing, error: chkErr } = await client
          .from('clinics')
          .select('id, active')
          .eq('id', linkedId)
          .maybeSingle();
        if (chkErr) return { ok: false, error: chkErr.message };
        if (!existing) return { ok: false, error: 'Diese Klinik gibt es nicht in den Stammdaten.' };

        // Eine stillgelegte Klinik waere nach der Freigabe in keiner Auswahl
        // sichtbar — listClinics() filtert auf active. Also mit aufnehmen.
        if (!existing.active) {
          const { error: aktErr } = await client
            .from('clinics').update({ active: true }).eq('id', linkedId);
          if (aktErr) return { ok: false, error: aktErr.message };
        }
      }

      // clinic_details auf approved setzen
      const { data, error } = await client
        .from('clinic_details')
        .update({
          status:           'approved',
          linked_clinic_id: linkedId,
          approved_at:      new Date().toISOString(),
          approved_by:      s.id,
          rejection_reason: null
        })
        .eq('id', clinicAccountId)
        .select('id, status, linked_clinic_id, approved_at')
        .single();
      if (error) return { ok: false, error: error.message };

      // Auch profiles.status auf approved setzen, damit Login klappt
      await client.from('profiles').update({ status: 'approved' }).eq('id', clinicAccountId);

      return { ok: true, details: data };
    } catch(e) {
      console.error('[LPR] approveClinic:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Klinik-Anmeldung ablehnen.
   */
  async function rejectClinic(clinicAccountId, reason) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann ablehnen.' };
    }
    if (!clinicAccountId) return { ok: false, error: 'Keine Klinik-ID übergeben.' };
    const r = (reason || '').trim();
    if (r.length < 5) return { ok: false, error: 'Bitte eine kurze Begründung angeben (min. 5 Zeichen).' };

    try {
      const client = await sb();
      const { data, error } = await client
        .from('clinic_details')
        .update({
          status:           'rejected',
          rejection_reason: r,
          approved_at:      null,
          approved_by:      null,
          linked_clinic_id: null
        })
        .eq('id', clinicAccountId)
        .select('id, status, rejection_reason')
        .single();
      if (error) return { ok: false, error: error.message };

      await client.from('profiles').update({ status: 'rejected' }).eq('id', clinicAccountId);

      return { ok: true, details: data };
    } catch(e) {
      console.error('[LPR] rejectClinic:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ───────────────────────────────────────────────────────
  // Klinik-Anmeldung (Etappe 5)
  // Onboarding neu: Klinik meldet sich per oeffentlichem Formular an → landet
  // in clinic_applications, OHNE Auth-Konto → Vorstand prueft → Freigabe legt
  // erst jetzt das Konto an (Function klinik-freigeben) und verknuepft es mit
  // clinic_details/clinics, genau wie approveClinic() es fuer bestehende
  // Konten schon tut. Der alte Weg (register() mit role: 'klinik') legte das
  // Konto schon bei der Anmeldung an — siehe Kommentar dort.
  // ───────────────────────────────────────────────────────

  /**
   * Klinik-Anmeldung einreichen. Oeffentlich, ohne Session — die Function
   * klinik-anmeldung laeuft mit dem Service-Role-Key und legt nur eine Zeile
   * in clinic_applications an, KEIN Auth-Konto. Darum per fetch mit dem
   * publishable Key im apikey-Kopf statt ueber den (Session-)Client, Muster
   * wie in kalkulation.html (sendInvoices).
   *
   * daten: { clinicName, contactPerson, email, phone, address, postalCode,
   *          city, department }
   * Die Validierung hier ist nur fuer schnelles Feedback im Formular —
   * massgeblich prueft die Function serverseitig noch einmal.
   */
  async function submitClinicApplication(daten) {
    const d = daten || {};
    const clinicName    = (d.clinicName || '').trim();
    const contactPerson = (d.contactPerson || '').trim();
    const email          = (d.email || '').trim().toLowerCase();
    const phone          = (d.phone || '').trim();
    const postalCode     = (d.postalCode || '').trim();

    if (clinicName.length < 2)    return { ok: false, error: 'Bitte den Klinik-Namen angeben.' };
    if (contactPerson.length < 2) return { ok: false, error: 'Bitte einen Ansprechpartner angeben.' };
    if (phone.length < 4)         return { ok: false, error: 'Bitte eine Telefonnummer angeben.' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Bitte gültige E-Mail eingeben.' };
    if (postalCode !== '' && !/^\d{5}$/.test(postalCode)) {
      return { ok: false, error: 'PLZ muss aus 5 Ziffern bestehen oder leer sein.' };
    }

    try {
      const resp = await fetch(`${SUPABASE_URL}/functions/v1/klinik-anmeldung`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey':       SUPABASE_KEY
        },
        body: JSON.stringify({
          clinicName, contactPerson, email, phone,
          address:    (d.address || '').trim(),
          postalCode,
          city:       (d.city || '').trim(),
          department: (d.department || '').trim()
        })
      });
      const data = await resp.json();
      if (!resp.ok || data.ok === false) {
        return { ok: false, error: data.fehler || 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.' };
      }
      return { ok: true };
    } catch(e) {
      console.error('[LPR] submitClinicApplication:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Liste der Klinik-ANMELDUNGEN nach Status (pending/approved/rejected).
   * Anders als listClinicsByStatus() (bestehende Konten in clinic_details)
   * liest dies clinic_applications — dort landen Anmeldungen, bevor ueberhaupt
   * ein Konto existiert. Rollenpruefung woertlich wie dort.
   */
  async function listClinicApplications(status) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann diese Liste sehen.' };
    }
    if (!['pending', 'approved', 'rejected'].includes(status)) {
      return { ok: false, error: 'Ungültiger Status-Filter.' };
    }

    try {
      const client = await sb();
      const { data, error } = await client
        .from('clinic_applications')
        .select(`
          id, clinic_name, contact_person, email, phone, address, postal_code, city,
          department, status, rejection_reason, decided_at, decided_by,
          created_profile_id, created_at
        `)
        .eq('status', status)
        .order('created_at', { ascending: status === 'pending' });
      if (error) return { ok: false, error: error.message };
      return { ok: true, applications: data || [] };
    } catch(e) {
      console.error('[LPR] listClinicApplications:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Klinik-Anmeldung freigeben. Ruft die Function klinik-freigeben
   * per functions.invoke auf (Muster: resendClaimMail) — dort entsteht jetzt
   * erst das Auth-Konto. Zwei Wege, dieselbe Wahl wie bei approveClinic():
   *   - Existierender clinics-Eintrag: opts.linkedClinicId
   *   - Neuer Stammdaten-Eintrag: opts.createNewClinicId (text-Slug)
   * Die Slug-Regex hier ist nur eine Vorab-Pruefung fuer schnelles Feedback im
   * Dialog — massgeblich prueft die Function serverseitig noch einmal.
   */
  async function approveClinicApplication(id, opts) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann freigeben.' };
    }
    if (!id) return { ok: false, error: 'Keine Anmeldung übergeben.' };

    const linkedClinicId    = (opts?.linkedClinicId || '').trim();
    const createNewClinicId = (opts?.createNewClinicId || '').trim();

    if (!linkedClinicId && !createNewClinicId) {
      return { ok: false, error: 'Entweder bestehende Klinik wählen oder neue ID angeben.' };
    }
    if (createNewClinicId && !/^[a-z0-9-]{3,40}$/.test(createNewClinicId)) {
      return { ok: false, error: 'Neue Klinik-ID nur Kleinbuchstaben, Ziffern und Bindestriche, 3–40 Zeichen.' };
    }

    try {
      const body = { id };
      if (linkedClinicId) body.linkedClinicId = linkedClinicId;
      else body.createNewClinicId = createNewClinicId;

      const { data, error } = await (await sb())
        .functions.invoke('klinik-freigeben', { body });
      if (error) return { ok: false, error: error.message };
      if (data && data.ok === false) return { ok: false, error: data.fehler || 'Freigabe fehlgeschlagen.' };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] approveClinicApplication:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Klinik-Anmeldung ablehnen. Anders als approveClinicApplication()
   * direkt per PostgREST, ohne Edge Function — hier entsteht nichts, das eine
   * Service-Role braucht.
   *
   * BEFUND aus dem Bau von Task 3: Bricht eine Freigabe mitten im Ablauf ab,
   * steht created_profile_id schon, die Anmeldung aber noch auf 'pending'. Ein
   * Ablehnen wuerde dann ein bereits angelegtes, nie freigegebenes Konto
   * zurueckzulassen — eine Karteileiche. Darum: ist created_profile_id
   * gesetzt, wird die Ablehnung verweigert, und ein Mensch muss entscheiden.
   */
  async function rejectClinicApplication(id, grund) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'admin' && s.role !== 'board') {
      return { ok: false, error: 'Nur der Vorstand kann ablehnen.' };
    }
    if (!id) return { ok: false, error: 'Keine Anmeldung übergeben.' };
    const r = (grund || '').trim();
    if (r.length < 5) return { ok: false, error: 'Bitte eine kurze Begründung angeben (min. 5 Zeichen).' };

    try {
      const client = await sb();

      const { data: bestehend, error: loadErr } = await client
        .from('clinic_applications')
        .select('id, status, email, created_profile_id')
        .eq('id', id)
        .maybeSingle();
      if (loadErr) return { ok: false, error: loadErr.message };
      if (!bestehend) return { ok: false, error: 'Anmeldung nicht gefunden.' };

      // Zwei Pruefungen, nicht eine — beide noetig, keine ueberfluessig:
      //   1. created_profile_id: der Normalfall. klinik-freigeben setzt die
      //      Spalte SOFORT nach createUser(), noch vor allem anderen.
      //   2. Adresssuche in profiles: faengt den Fall ab, in dem genau DIESE
      //      Sicherung fehlschlaegt — das Konto (auth.users + profiles +
      //      clinic_details, Status 'pending') existiert bereits, aber
      //      created_profile_id blieb null. Ohne diese zweite Pruefung liesse
      //      sich die Anmeldung ablehnen, waehrend das Konto unsichtbar
      //      zurueckbleibt: "Offen" liest seit dieser Etappe nur noch
      //      clinic_applications, nicht mehr clinic_details — wortwoertlich
      //      der Fehler, den diese Etappe beseitigen soll, nur an neuer
      //      Stelle. eq() statt ilike(): in ilike ist "_" ein Platzhalter,
      //      und Unterstriche sind in Klinik-Adressen alltaeglich — eine
      //      ilike-Suche wuerde sonst fremde Konten treffen. Beide Seiten
      //      speichern die Adresse kleingeschrieben, eq() reicht vollstaendig.
      let vorhandenesKonto = !!bestehend.created_profile_id;
      if (!vorhandenesKonto && bestehend.email) {
        const { data: profilTreffer, error: profilErr } = await client
          .from('profiles')
          .select('id')
          .eq('email', bestehend.email)
          .maybeSingle();
        if (profilErr) return { ok: false, error: profilErr.message };
        vorhandenesKonto = !!profilTreffer;
      }
      if (vorhandenesKonto) {
        return {
          ok: false,
          error: 'Zu dieser Anmeldung existiert bereits ein Konto. Bitte erst die Freigabe abschließen oder das Konto entfernen, bevor Sie ablehnen.'
        };
      }

      const { data, error } = await client
        .from('clinic_applications')
        .update({
          status:           'rejected',
          rejection_reason: r,
          decided_at:       new Date().toISOString(),
          decided_by:       s.id
        })
        .eq('id', id)
        .select('id, status, rejection_reason')
        .single();
      if (error) return { ok: false, error: error.message };

      return { ok: true, application: data };
    } catch(e) {
      console.error('[LPR] rejectClinicApplication:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ============================================================
  // Klinik-Buchungen (Etappe 2)
  // ============================================================

  // Klinik sieht alle Verfügbarkeiten (availabilities), die noch nicht gebucht sind.
  // Zurück: Liste mit { id, volunteer_id, volunteer_name, date, shift, note }
  // Optional filter: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
  async function listAvailableShifts(filter) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', shifts: [] };
    try {
      const client = await sb();
      // Buchbare Schichten kommen serverseitig aus der RPC list_bookable_shifts:
      //  - Verfuegbarkeiten approved Volunteers
      //  - bereits (nicht-storniert) gebuchte Slots werden ausgeschlossen (klinik-uebergreifend)
      //  - nur Volunteers mit allen 5 gueltigen Pflichtdokumenten
      // Die Compliance-Pruefung laeuft mit SECURITY DEFINER in der DB, damit die
      // Klinik KEINEN Lesezugriff auf compliance_records braucht (DSGVO).
      const { data, error } = await client.rpc('list_bookable_shifts', {
        p_from: (filter && filter.from) || null,
        p_to:   (filter && filter.to)   || null
      });
      if (error) return { ok: false, error: error.message, shifts: [] };
      const shifts = (data || []).map(r => ({
        id: r.id,
        volunteer_id: r.volunteer_id,
        volunteer_name: r.volunteer_name || '—',
        date: r.date,
        shift: r.shift,
        note: r.note || ''
      }));
      return { ok: true, shifts };
    } catch(e) {
      console.error('[LPR] listAvailableShifts:', e);
      return { ok: false, error: 'Netzwerkfehler.', shifts: [] };
    }
  }

  /**
   * Verfuegbare Dienste je Datum und Schicht — OHNE Namen.
   *
   * Der Unterschied zu listAvailableShifts ist der Kern der blinden Vergabe:
   * die Namen werden nicht ausgeblendet, sie verlassen die Datenbank gar
   * nicht erst. Alles andere waere nur eine Sichtblende im Browser.
   */
  async function listBookableSlots(filter) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', slots: [] };
    try {
      const client = await sb();
      const { data, error } = await client.rpc('list_bookable_slots', {
        p_from: (filter && filter.from) || null,
        p_to:   (filter && filter.to)   || null
      });
      if (error) return { ok: false, error: error.message, slots: [] };
      const slots = (data || []).map(r => ({
        date: r.datum,
        shift: r.schicht,
        anzahl: r.anzahl,
        // Getrennt nach Tarif, damit die Klinik sieht, ob jemand mit
        // Pflegeausbildung dabei ist. Ein leerer Tarif zaehlt als T2 —
        // so ergeben beide Zahlen zusammen immer die Gesamtzahl.
        anzahl_t1: r.anzahl_t1 || 0,
        anzahl_t2: r.anzahl_t2 || 0
      }));
      return { ok: true, slots };
    } catch(e) {
      console.error('[LPR] listBookableSlots:', e);
      return { ok: false, error: 'Netzwerkfehler.', slots: [] };
    }
  }

  /**
   * Dienst buchen, ohne eine Person auszuwaehlen.
   *
   * Die Klinik uebergibt Datum, Schicht und die Angaben zum Einsatz. Wer den
   * Dienst bekommt, entscheidet die Vergaberegel in der Datenbank
   * (naechste_sitzwache): wenigste Dienste in 90 Tagen, dann laengste Pause,
   * dann Streuwert. Den Namen nennt erst die Antwort.
   */
  async function bookShiftFair(payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!payload || !payload.date || !payload.shift) {
      return { ok: false, error: 'Datum und Schicht sind Pflicht.' };
    }
    try {
      const client = await sb();
      const { data, error } = await client.rpc('book_shift_fair', {
        p_date:          payload.date,
        p_shift:         payload.shift,
        p_station:       payload.station || null,
        p_station_phone: payload.station_phone || null,
        p_room:          payload.patient_room || null,
        p_fallnummer:    payload.fallnummer || null,
        p_flags:         Array.isArray(payload.patient_flags) ? payload.patient_flags : [],
        p_notes:         payload.patient_notes || null,
        // 1 oder 2 — mehr laesst die Datenbank nicht zu. Alles andere wird
        // hier auf 1 gezogen, damit ein verirrter Wert nicht als Fehler beim
        // Buchen ankommt.
        p_patient_count: payload.patient_count === 2 ? 2 : 1,
        // 'T1' | 'T2' | null. Ohne Wert vergibt die Datenbank wie bisher
        // ueber alle Tarife hinweg — der Aufruf bleibt abwaertskompatibel.
        p_tarif: (payload.tarif === 'T1' || payload.tarif === 'T2') ? payload.tarif : null
      });
      if (error) return { ok: false, error: error.message };
      const z = Array.isArray(data) ? data[0] : data;
      if (!z) return { ok: false, error: 'Zuteilung nicht möglich.' };
      return {
        ok: true,
        booking: {
          id: z.booking_id,
          volunteer_id: z.volunteer_id,
          volunteer_name: z.volunteer_name,
          date: z.datum,
          shift: z.schicht,
          tarif: z.tarif || 'T2'
        }
      };
    } catch(e) {
      console.error('[LPR] bookShiftFair:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Klinik bucht eine konkrete Schicht.
  // payload: { volunteer_id, date, shift, patient_room, patient_flags: [...], patient_notes }
  async function bookShift(payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (s.role !== 'clinic' && s.role !== 'klinik') {
      return { ok: false, error: 'Nur Kliniken können Schichten buchen.' };
    }
    if (!payload || !payload.volunteer_id || !payload.date || !payload.shift) {
      return { ok: false, error: 'Fehlende Pflichtfelder (volunteer_id, date, shift).' };
    }
    const validShifts = ['morning', 'afternoon', 'night'];
    if (!validShifts.includes(payload.shift)) {
      return { ok: false, error: 'Ungültige Schicht.' };
    }
    const flags = Array.isArray(payload.patient_flags) ? payload.patient_flags : [];
    const room  = (payload.patient_room || '').trim() || null;
    const notes = (payload.patient_notes || '').trim() || null;
    // Station und Fallnummer stehen getrennt, weil der Einsatznachweis sie
    // getrennt ausweist. patient_room traegt nur noch die Zimmernummer.
    const station    = (payload.station || '').trim() || null;
    const fallnummer = (payload.fallnummer || '').trim() || null;
    // Direktnummer der Station: die Sitzwache braucht sie, wenn sie sich
    // verspaetet. clinics.phone ist die Zentrale und hilft dann nicht.
    const stationPhone = (payload.station_phone || '').trim().slice(0, 40) || null;

    try {
      const client = await sb();

      // Compliance wird serverseitig durch den Trigger trg_enforce_booking_compliance
      // erzwungen (Volunteer muss alle 4 Pflichtdokumente gueltig + approved haben).
      // Kein clientseitiger compliance_records-Read mehr -- Kliniken haben darauf
      // bewusst keinen Zugriff (DSGVO).

      const { data, error } = await client
        .from('bookings')
        .insert({
          volunteer_id: payload.volunteer_id,
          clinic_id: s.id,
          date: payload.date,
          shift: payload.shift,
          status: 'planned',
          station: station,
          fallnummer: fallnummer,
          station_phone: stationPhone,
          patient_room: room,
          patient_flags: flags,
          patient_notes: notes,
          patient_count: payload.patient_count === 2 ? 2 : 1
        })
        .select()
        .single();
      if (error) {
        // 23505 = unique violation → schon gebucht
        if (error.code === '23505') {
          return { ok: false, error: 'Diese Schicht ist nicht mehr verfügbar.' };
        }
        return { ok: false, error: error.message };
      }
      return { ok: true, booking: data };
    } catch(e) {
      console.error('[LPR] bookShift:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Klinik sieht eigene Buchungen mit Volunteer-Namen.
  async function getMyClinicBookings(filter) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', bookings: [] };
    try {
      let q = (await sb())
        .from('bookings')
        .select('id, volunteer_id, date, shift, status, station, fallnummer, patient_room, patient_flags, patient_notes, patient_count, created_at, cancelled_at, cancelled_by_user_id, cancellation_reason, station_phone, unterwegs_ts, eta_ts, no_show_marked_at, no_show_note, beginn_zeit, stunden_geplant, profiles!bookings_volunteer_id_fkey(full_name)')
        .eq('clinic_id', s.id)
        .order('date', { ascending: false });
      if (filter && filter.status) q = q.eq('status', filter.status);
      if (filter && filter.from)   q = q.gte('date', filter.from);
      if (filter && filter.to)     q = q.lte('date', filter.to);
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, bookings: [] };
      const bookings = (data || []).map(b => ({
        id: b.id,
        volunteer_id: b.volunteer_id,
        volunteer_name: b.profiles && b.profiles.full_name || '—',
        date: b.date,
        shift: b.shift,
        status: b.status,
        station: b.station,
        fallnummer: b.fallnummer,
        patient_room: b.patient_room,
        patient_flags: b.patient_flags || [],
        patient_notes: b.patient_notes,
        patient_count: b.patient_count || 1,
        created_at: b.created_at,
        cancelled_at: b.cancelled_at,
        cancelled_by_user_id: b.cancelled_by_user_id,
        cancellation_reason: b.cancellation_reason,
        station_phone: b.station_phone,
        unterwegs_ts: b.unterwegs_ts,
        eta_ts: b.eta_ts,
        no_show_marked_at: b.no_show_marked_at,
        no_show_note: b.no_show_note
      }));
      return { ok: true, bookings };
    } catch(e) {
      console.error('[LPR] getMyClinicBookings:', e);
      return { ok: false, error: 'Netzwerkfehler.', bookings: [] };
    }
  }

  // ───────────────────────────────────────────────────────
  // Ungedeckter Bedarf ("Fehlbedarf")
  //
  // Findet eine Klinik im Kalender niemanden, entstand bisher ueberhaupt keine
  // Zeile: Der Bedarf war weg, sobald der Tab zu war. Die Kapazitaets-Ampel
  // zaehlte deshalb im Zaehler UND im Nenner nur Buchungen, die es gibt — und
  // wurde umso gruener, je mehr Sitzwachen fehlten. Diese Meldung ist der
  // Nenner, den es bisher nicht gab.
  //
  // Bewusst KEINE Sperre gegen Doppelmeldungen: Zwei Patient:innen in derselben
  // Schicht sind zwei Luecken. Ein Index darauf wuerde echte zweite Faelle
  // verschlucken und die Ampel wieder zu gruen faerben; gegen den versehentlichen
  // Doppelklick hilft die Rueckfrage im Frontend.
  // ───────────────────────────────────────────────────────

  const FEHLBEDARF_SCHICHTEN = ['morning', 'afternoon', 'night'];

  // 'qualification_missing' fehlt hier mit Absicht: Bei der Buchung spielt die
  // Qualifikation keine Rolle, die Klinik sieht sie gar nicht — sie kann daraus
  // also keine Luecke melden. In der Pruefregel der Tabelle bleibt der Wert
  // erhalten, falls der Vorstand ihn einmal selbst setzt.
  const FEHLBEDARF_GRUENDE = ['no_volunteer', 'short_notice', 'other'];

  /**
   * Die Klinik meldet, dass sie fuer eine Schicht niemanden gefunden hat.
   *
   * Schreibt direkt in unstaffed_requests, ohne RPC davor: Die Policy
   * unstaffed_clinic_insert (is_approved_clinic() AND reported_by = auth.uid())
   * existiert genau dafuer. Eine Funktion mit security definer wuerde sie
   * uebergehen und damit wertlos machen.
   */
  async function meldeFehlbedarf({ datum, schicht, station, grund, notiz } = {}) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    // Rollenpruefung nur der Bequemlichkeit halber — sie erspart der Nutzerin
    // eine kryptische Datenbankmeldung. Der Riegel ist die Policy, nicht diese
    // Zeile. 'klinik' ist die Frontend-Schreibweise von 'clinic'.
    if (s.role !== 'klinik') return { ok: false, error: 'Nur für Klinik-Konten.' };

    if (!datum) return { ok: false, error: 'Bitte ein Datum angeben.' };
    if (!FEHLBEDARF_SCHICHTEN.includes(schicht)) return { ok: false, error: 'Bitte eine Schicht wählen.' };
    if (!FEHLBEDARF_GRUENDE.includes(grund))     return { ok: false, error: 'Bitte einen Grund wählen.' };

    const d = new Date(datum + 'T00:00:00');
    if (isNaN(d.getTime())) return { ok: false, error: 'Das Datum ist nicht lesbar.' };
    // Vergangenheit ist ausdruecklich erlaubt: Wer erst am Abend dazu kommt,
    // soll die Luecke von heute Morgen noch melden koennen. Nur weit in der
    // Zukunft ergibt es keinen Sinn — dort steht noch gar nicht fest, ob sich
    // jemand meldet.
    const grenze = new Date();
    grenze.setHours(0, 0, 0, 0);
    grenze.setDate(grenze.getDate() + 60);
    if (d > grenze) {
      return { ok: false, error: 'Bitte nur Bedarf melden, der höchstens 60 Tage in der Zukunft liegt.' };
    }

    // clinic_name ist ein Pflichtfeld. Scheitert der Stammsatz, wird hier
    // KEIN Ersatzwert eingesetzt, sondern abgebrochen: Eine Zeile ohne Klinik
    // waere in der Auswertung niemandem zuzuordnen und wuerde die Zahl nur
    // scheinbar verbessern.
    const mine = await getMyClinic();
    if (!mine.ok) return { ok: false, error: mine.error || 'Ihre Klinik-Daten konnten nicht geladen werden.' };
    const details = mine.details;
    if (!details || !details.clinic_name) {
      return { ok: false, error: 'Ihre Klinik-Daten sind noch nicht vollständig hinterlegt. Bitte melden Sie sich bei uns.' };
    }

    try {
      const { error } = await (await sb())
        .from('unstaffed_requests')
        .insert({
          reported_by:    s.id,
          source:         'clinic',
          // Hier steht ein Wert, den niemand gewaehlt hat: Die Unterscheidung
          // A/B stammt aus einem Briefing und existiert im Betrieb nicht. Die
          // Spalte ist aber Pflicht und ihre Pruefregel laesst nur 'A' oder 'B'
          // zu. Wer spaeter nach care_level auswertet, wertet deshalb nichts
          // aus — die Klinik wird danach absichtlich nicht gefragt.
          care_level:     'A',
          // Darf null sein: Eine Klinik ist erst dann mit einem Katalogeintrag
          // verknuepft, wenn der Vorstand sie zugeordnet hat.
          clinic_id:      details.linked_clinic_id || null,
          clinic_name:    details.clinic_name,
          requested_date: datum,
          shift:          schicht,
          station:        (station || '').trim() || null,
          reason:         grund,
          notes:          (notiz  || '').trim() || null
        });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] meldeFehlbedarf:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Gemeldeter Fehlbedarf je Klinik, Monat und Grund — fuer den Vorstand.
   *
   * Die Zugangspruefung steckt in der Datenbankfunktion selbst (security
   * definer mit is_board()-Tor). Die Rollenabfrage hier spart nur den Netzweg.
   */
  async function getBoardFehlbedarf(tage) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.', zeilen: [] };
    }
    const n = Number(tage);
    try {
      const { data, error } = await (await sb())
        .rpc('board_fehlbedarf', { p_tage: n > 0 ? n : 90 });
      if (error) return { ok: false, error: error.message, zeilen: [] };
      return { ok: true, zeilen: data || [] };
    } catch(e) {
      console.error('[LPR] getBoardFehlbedarf:', e);
      return { ok: false, error: 'Netzwerkfehler.', zeilen: [] };
    }
  }

  // Klinik storniert eine eigene Buchung (nur planned, nicht completed).
  // Begründung ist Pflicht und wird — wie bei der Volunteer-Variante — samt
  // Metadaten protokolliert. Die kostenpflichtige Kurzfrist-Markierung
  // (late_cancellation) folgt mit AP2 (DB-Migration).
  async function cancelClinicBooking(bookingId, reason) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const r = (reason || '').trim();
    if (r.length < 10) return { ok: false, error: 'Bitte eine kurze Begründung angeben (min. 10 Zeichen).' };
    try {
      const client = await sb();
      const { data, error } = await client
        .from('bookings')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancelled_by_user_id: s.id,
          cancellation_reason: r
        })
        .eq('id', bookingId)
        .eq('clinic_id', s.id)
        // 'confirmed' gehoert dazu: die Bestaetigung der Sitzwache darf eine
        // Buchung nicht unstornierbar machen. Nur abgeschlossene und bereits
        // stornierte Dienste sind zu.
        .in('status', ['planned', 'confirmed'])
        .select()
        .single();
      if (error) return { ok: false, error: error.message };
      if (!data)  return { ok: false, error: 'Buchung nicht gefunden oder nicht stornierbar.' };
      return { ok: true, booking: data };
    } catch(e) {
      console.error('[LPR] cancelClinicBooking:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Volunteer storniert eigene Klinik-Buchung mit Begründung
  async function cancelMyClinicBooking(bookingId, reason) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const r = (reason || '').trim();
    if (r.length < 10) return { ok: false, error: 'Bitte eine kurze Begründung angeben (min. 10 Zeichen).' };
    try {
      const client = await sb();
      const { data, error } = await client
        .from('bookings')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancelled_by_user_id: s.id,
          cancellation_reason: r
        })
        .eq('id', bookingId)
        .eq('volunteer_id', s.id)
        // siehe cancelClinicBooking: bestaetigt heisst nicht unwiderruflich.
        .in('status', ['planned', 'confirmed'])
        .select()
        .single();
      if (error)  return { ok: false, error: error.message };
      if (!data)  return { ok: false, error: 'Buchung nicht gefunden oder nicht stornierbar.' };
      return { ok: true, booking: data };
    } catch(e) {
      console.error('[LPR] cancelMyClinicBooking:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Die Klinik meldet, dass niemand erschienen ist.
   *
   * ALS RPC UND NICHT ALS UPDATE: Die Klinik darf das nur ab Dienstbeginn und
   * nur innerhalb der Frist, und nur bei einem Dienst, der noch nicht
   * abgeschlossen ist. Die Regel steht in set_booking_no_show — an einer
   * Stelle, die sich vom Browser aus nicht umgehen laesst.
   *
   * Der Vorstand kommt durch dieselbe Funktion, aber ohne Fenster.
   */
  async function setBookingNoShow(bookingId, note) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const { data, error } = await (await sb())
        .rpc('set_booking_no_show', { p_booking_id: bookingId, p_note: (note || null) });
      if (error) return { ok: false, error: error.message };
      return { ok: true, booking: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] setBookingNoShow:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** No-Show zuruecknehmen. Nur Vorstand — die Klinik meldet, sie entscheidet nicht. */
  async function clearBookingNoShow(bookingId, neuerStatus) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur der Vorstand kann das zurücknehmen.' };
    }
    try {
      const { data, error } = await (await sb())
        .rpc('clear_booking_no_show', {
          p_booking_id: bookingId,
          p_neuer_status: neuerStatus || 'completed'
        });
      if (error) return { ok: false, error: error.message };
      return { ok: true, booking: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] clearBookingNoShow:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Ehrenamtliche:r bestätigt eigenen Einsatz (planned -> confirmed) via RPC.
  async function confirmMyBooking(bookingId) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    try {
      const client = await sb();
      const { data, error } = await client.rpc('confirm_my_booking', { p_booking_id: bookingId });
      if (error) return { ok: false, error: error.message };
      return { ok: true, booking: Array.isArray(data) ? data[0] : data };
    } catch(e) {
      console.error('[LPR] confirmMyBooking:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Sitzwache meldet: "Ich bin unterwegs, ca. X Minuten."
   *
   * Setzt unterwegs_ts/eta_ts und bestaetigt eine noch offene Buchung gleich
   * mit (siehe RPC set_my_unterwegs). Die Ankunftszeit rechnet die Datenbank
   * aus — die Uhr des Telefons entscheidet nicht, was auf dem Stationsmonitor
   * steht.
   */
  async function setUnterwegs(bookingId, minuten) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const m = Number(minuten);
    if (!Number.isFinite(m) || m < 0 || m > 240) {
      return { ok: false, error: 'Bitte eine Ankunft zwischen 0 und 240 Minuten wählen.' };
    }
    try {
      const client = await sb();
      const { data, error } = await client.rpc('set_my_unterwegs', {
        p_booking_id: bookingId,
        p_eta_minuten: Math.round(m)
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, booking: Array.isArray(data) ? data[0] : data };
    } catch(e) {
      console.error('[LPR] setUnterwegs:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Wie steht es um die Anreise? Eine Stelle fuer alle drei Ansichten
   * (Sitzwache, Klinik, Vorstand), damit dieselbe Buchung ueberall dasselbe
   * sagt. Gibt null zurueck, solange nichts gemeldet ist.
   *
   * einsatzInfo ist optional — liegt sie vor und laeuft der Einsatz schon,
   * zaehlt die Ankunft nicht mehr, sondern die Anwesenheit.
   */
  function anreiseStatus(booking, einsatzInfo) {
    if (!booking) return null;
    const uhr = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    if (einsatzInfo && einsatzInfo.einsatz_status === 'laufend') {
      return {
        art: 'vor_ort',
        text: einsatzInfo.beginn_ts ? 'Vor Ort seit ' + uhr(einsatzInfo.beginn_ts) + ' Uhr' : 'Vor Ort'
      };
    }
    if (!booking.unterwegs_ts) return null;
    const eta = booking.eta_ts ? new Date(booking.eta_ts) : null;
    if (!eta) return { art: 'unterwegs', text: 'Unterwegs' };
    const ueberfaellig = eta.getTime() < Date.now();
    return {
      art: ueberfaellig ? 'ueberfaellig' : 'unterwegs',
      text: (ueberfaellig ? 'Unterwegs · angekündigt war ' : 'Unterwegs · Ankunft ca. ')
            + uhr(eta) + ' Uhr',
      eta_uhr: uhr(eta),
      gemeldet_um: uhr(booking.unterwegs_ts)
    };
  }

  // ═══════════════════════════════════════════════════════
  // WEB PUSH
  //
  // Der oeffentliche VAPID-Schluessel darf im Quelltext stehen — er ist die
  // Ausweisseite des Absenders, nicht das Geheimnis. Der private Teil liegt
  // als Secret bei der Edge Function und nirgends sonst.
  // ═══════════════════════════════════════════════════════

  const VAPID_PUBLIC = 'BMPiIF3_RZoOXkBVVPO2vWIStrAe5DgPalPcyyjJc4fq4aZ4hykwRkbH8cdSvxHeBhDamJcqQcy4xLOW4R80tNY';

  /** base64url → Uint8Array; so will es subscribe(). */
  function vapidBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const roh = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const arr = new Uint8Array(roh.length);
    for (let i = 0; i < roh.length; i++) arr[i] = roh.charCodeAt(i);
    return arr;
  }

  function istIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
           (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function alsAppGestartet() {
    return window.navigator.standalone === true ||
           window.matchMedia('(display-mode: standalone)').matches;
  }

  /**
   * Geht Push auf diesem Geraet ueberhaupt — und wenn nicht, warum?
   *
   * Der Grund ist wichtiger als das Ja/Nein: auf dem iPhone fehlt Push nicht,
   * es ist nur an eine Bedingung geknuepft, die man erklaeren muss. "Wird
   * nicht unterstuetzt" waere dort schlicht falsch.
   */
  function pushMoeglich() {
    if (!('serviceWorker' in navigator)) {
      return { moeglich: false, grund: 'Dieser Browser kann keine Benachrichtigungen empfangen.' };
    }
    if (!('PushManager' in window) || !('Notification' in window)) {
      if (istIOS() && !alsAppGestartet()) {
        return {
          moeglich: false,
          grund: 'Auf dem iPhone und iPad gehen Mitteilungen nur, wenn die Seite auf dem Home-Bildschirm liegt: '
               + 'unten auf „Teilen" tippen, dann „Zum Home-Bildschirm". Danach die App von dort öffnen.',
          ios: true
        };
      }
      return { moeglich: false, grund: 'Dieser Browser kann keine Benachrichtigungen empfangen.' };
    }
    return { moeglich: true, grund: '' };
  }

  /** Was ist der aktuelle Stand auf diesem Geraet? */
  async function pushStatus() {
    const m = pushMoeglich();
    if (!m.moeglich) return { ok: true, moeglich: false, aktiv: false, erlaubnis: 'nicht_moeglich', grund: m.grund, ios: !!m.ios };
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const abo = reg ? await reg.pushManager.getSubscription() : null;
      return { ok: true, moeglich: true, aktiv: !!abo, erlaubnis: Notification.permission, grund: '' };
    } catch(e) {
      console.error('[LPR] pushStatus:', e);
      return { ok: false, moeglich: true, aktiv: false, erlaubnis: 'unbekannt', grund: 'Status nicht lesbar.' };
    }
  }

  /** Kurzer Klartext-Name, damit man in der Abo-Liste sein Geraet wiedererkennt. */
  function geraeteName() {
    const ua = navigator.userAgent;
    const geraet = /iPhone/.test(ua) ? 'iPhone'
                 : /iPad/.test(ua) ? 'iPad'
                 : /Android/.test(ua) ? 'Android'
                 : /Macintosh/.test(ua) ? 'Mac'
                 : /Windows/.test(ua) ? 'Windows' : 'Gerät';
    const browser = /Edg\//.test(ua) ? 'Edge'
                  : /Chrome\//.test(ua) ? 'Chrome'
                  : /Firefox\//.test(ua) ? 'Firefox'
                  : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return geraet + ' · ' + browser;
  }

  /**
   * Mitteilungen einschalten.
   *
   * Die Erlaubnisfrage des Browsers darf NUR aus einem Klick heraus kommen —
   * ungefragt beim Seitenaufruf ist sie in jedem Browser eine schlechte
   * Erfahrung und in manchen gleich dauerhaft gesperrt. Diese Funktion gehoert
   * deshalb an einen Knopf, nicht in den Start der Seite.
   */
  async function pushAnmelden() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const m = pushMoeglich();
    if (!m.moeglich) return { ok: false, error: m.grund, ios: !!m.ios };

    try {
      const erlaubnis = await Notification.requestPermission();
      if (erlaubnis !== 'granted') {
        return { ok: false, error: erlaubnis === 'denied'
          ? 'Der Browser blockiert Mitteilungen für diese Seite. Das lässt sich nur in den Browser-Einstellungen wieder freigeben.'
          : 'Ohne Erlaubnis können wir nichts schicken.' };
      }

      const reg = await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;

      // Ein vorhandenes Abo weiterverwenden; nur wenn es zu einem anderen
      // Schluessel gehoert, muss es weg — sonst kommt beim Zustellen ein
      // Fehler, den man dem Geraet nicht ansieht.
      let abo = await reg.pushManager.getSubscription();
      if (abo) {
        const alt = abo.options && abo.options.applicationServerKey;
        const gleich = alt && new Uint8Array(alt).every((b, i) => b === vapidBytes(VAPID_PUBLIC)[i]);
        if (!gleich) { await abo.unsubscribe(); abo = null; }
      }
      if (!abo) {
        abo = await reg.pushManager.subscribe({
          userVisibleOnly: true,           // ohne sichtbare Meldung geht es nicht — und soll es auch nicht
          applicationServerKey: vapidBytes(VAPID_PUBLIC)
        });
      }

      const j = abo.toJSON();
      const client = await sb();
      const { error } = await client.rpc('push_abo_speichern', {
        p_endpoint: abo.endpoint,
        p_p256dh:   j.keys && j.keys.p256dh,
        p_auth:     j.keys && j.keys.auth,
        p_geraet:   geraeteName()
      });
      if (error) return { ok: false, error: error.message };

      return { ok: true, geraet: geraeteName() };
    } catch(e) {
      console.error('[LPR] pushAnmelden:', e);
      return { ok: false, error: 'Einschalten fehlgeschlagen: ' + (e && e.message ? e.message : 'unbekannt') };
    }
  }

  /** Mitteilungen auf diesem Geraet abschalten — Abo weg, Zeile weg. */
  async function pushAbmelden() {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const abo = reg ? await reg.pushManager.getSubscription() : null;
      if (!abo) return { ok: true };
      const endpoint = abo.endpoint;
      await abo.unsubscribe();
      const client = await sb();
      // Die Zeile loeschen, nicht nur das Abo: sonst schickt der Server
      // weiter an eine tote Adresse und haelt sie fuer erreichbar.
      const { error } = await client.from('push_abos').delete().eq('endpoint', endpoint);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] pushAbmelden:', e);
      return { ok: false, error: 'Abschalten fehlgeschlagen.' };
    }
  }

  /**
   * Den Schalter fuer Mitteilungen in einen fertigen Kasten zeichnen.
   *
   * Steht hier und nicht in der Seite, weil es den Kasten inzwischen zweimal
   * gibt: im "Mein Bereich" der Ehrenamtlichen und in der Sitzwachen-
   * Verwaltung des Vorstands. Zwei Kopien laufen ueber die Monate
   * auseinander — und dann verhaelt sich derselbe Schalter je nach Seite
   * anders, ohne dass es jemandem auffaellt.
   *
   * Aufgeteilt ist es so: die Seite bringt Markup und Wortlaut mit, diese
   * Funktion nur den Zustand. Deshalb kann der Kasten auf jeder Seite im
   * dortigen Stil stehen, ohne dass die Mechanik dafuer angefasst wird.
   *
   * Erwartet im container:
   *   [data-push="text"]  Absatz, in dem die Lage erklaert wird
   *   [data-push="an"]    Knopf zum Einschalten
   *   [data-push="aus"]   Knopf zum Abschalten (darf fehlen)
   *
   * optionen.textAus / optionen.textAn: der Wortlaut fuer "noch aus" und
   * "laeuft". Er unterscheidet sich, weil es fuer Ehrenamtliche um die eigene
   * Buchung geht und fuer den Vorstand um jede Buchung im Verein.
   *
   * Der Kasten bleibt versteckt, bis feststeht, was das Geraet kann. Wo Push
   * nicht geht, steht der GRUND da statt eines toten Knopfes — auf dem iPhone
   * ist das kein Mangel des Browsers, sondern eine Bedingung, die man
   * erklaeren kann ("erst zum Home-Bildschirm hinzufuegen").
   *
   * Die Erlaubnisfrage stellt der Browser erst auf Klick. Ungefragt beim
   * Seitenaufruf ist sie eine schlechte Erfahrung — und in manchen Browsern
   * gleich eine dauerhafte Sperre.
   */
  async function pushBlockRendern(container, optionen) {
    const opt = optionen || {};
    if (!container) return { ok: false, error: 'Kein Kasten übergeben.' };
    const text     = container.querySelector('[data-push="text"]');
    const anKnopf  = container.querySelector('[data-push="an"]');
    const ausKnopf = container.querySelector('[data-push="aus"]');
    if (!text || !anKnopf) return { ok: false, error: 'Kasten unvollständig.' };

    const zeichnen = (st) => {
      container.hidden = false;
      if (!st.moeglich) {
        text.textContent = st.grund;
        anKnopf.hidden = true;
        if (ausKnopf) ausKnopf.hidden = true;
        return;
      }
      if (st.erlaubnis === 'denied') {
        text.textContent = 'Der Browser blockiert Mitteilungen für diese Seite. '
          + 'Das lässt sich nur in den Einstellungen des Browsers wieder freigeben.';
        anKnopf.hidden = true;
        if (ausKnopf) ausKnopf.hidden = true;
        return;
      }
      if (st.aktiv) {
        text.textContent = opt.textAn || 'Mitteilungen sind auf diesem Gerät eingeschaltet.';
        anKnopf.hidden = true;
        if (ausKnopf) ausKnopf.hidden = false;
      } else {
        text.textContent = opt.textAus || 'Wir sagen dir sofort Bescheid — auch dann, wenn du gerade keine E-Mails liest.';
        anKnopf.hidden = false;
        if (ausKnopf) ausKnopf.hidden = true;
      }
    };

    try {
      zeichnen(await pushStatus());

      // onclick statt addEventListener: der Kasten darf ohne Schaden mehrfach
      // gezeichnet werden (der Service Worker stoesst das an, wenn ein Abo
      // erneuert wurde), und dabei sollen sich keine Handler stapeln.
      anKnopf.onclick = async () => {
        anKnopf.disabled = true;
        const vorher = anKnopf.textContent;
        anKnopf.textContent = 'Einen Moment…';
        const res = await pushAnmelden();
        anKnopf.disabled = false;
        anKnopf.textContent = vorher;
        if (!res.ok) { showToast(res.error || 'Einschalten fehlgeschlagen.', 'warn'); }
        else { showToast('Mitteilungen sind an — auf ' + res.geraet + '.'); }
        zeichnen(await pushStatus());
      };

      if (ausKnopf) ausKnopf.onclick = async () => {
        ausKnopf.disabled = true;
        const res = await pushAbmelden();
        ausKnopf.disabled = false;
        if (!res.ok) showToast(res.error || 'Abschalten fehlgeschlagen.', 'warn');
        else showToast('Mitteilungen auf diesem Gerät abgeschaltet.');
        zeichnen(await pushStatus());
      };

      return { ok: true };
    } catch(e) {
      console.error('[LPR] pushBlockRendern:', e);
      return { ok: false, error: 'Schalter konnte nicht gezeichnet werden.' };
    }
  }

  /**
   * Stiller Abgleich beim Seitenstart.
   *
   * Der Push-Dienst darf ein Abo jederzeit austauschen. Passiert das, waehrend
   * KEIN Fenster offen ist — der Normalfall, denn Push kommt gerade dann, wenn
   * die App zu ist —, geht die Meldung von sw.js ins Leere. Danach liegt im
   * Browser eine neue Adresse, in push_abos steht die alte, und der Kasten
   * behauptet weiter "eingeschaltet". Niemand erfaehrt es, bis sich jemand
   * wundert, dass seit Wochen nichts mehr kam.
   *
   * Deshalb wird die Adresse bei jedem Seitenstart nachgetragen — und zwar
   * STILL. Kein Toast, keine Rueckfrage, kein Knopf: Es gibt nichts zu
   * entscheiden, und eine Fehlermeldung fuer einen Abgleich, den niemand
   * angefordert hat, waere schlimmer als der Fehler selbst.
   *
   * Was der Abgleich ausdruecklich NICHT tut:
   * — Er fragt nicht nach der Erlaubnis. Notification.requestPermission()
   *   kehrt bei erteilter Erlaubnis zwar sofort zurueck, aber der Abgleich
   *   hat mit der Erlaubnis nichts zu schaffen und fasst sie nicht an.
   * — Er meldet nichts neu an. Liegt im Browser kein Abo, hat die Person es
   *   abgeschaltet; eine stille Neuanmeldung liefe gegen ihren Willen.
   *
   * Die alte, tote Zeile bleibt zunaechst stehen — ihre Adresse kennt der
   * Browser nicht mehr. send-push raeumt sie beim naechsten Versand weg,
   * sobald der Push-Dienst mit 404/410 antwortet.
   */
  async function pushAboAbgleichen() {
    try {
      if (!getSession()) return { ok: true, uebersprungen: 'nicht angemeldet' };
      // Erst die Faehigkeit pruefen: auf dem iPhone ausserhalb des
      // Home-Bildschirms gibt es 'Notification' gar nicht, der Zugriff auf
      // .permission wuerde werfen.
      if (!pushMoeglich().moeglich) return { ok: true, uebersprungen: 'nicht möglich' };
      if (Notification.permission !== 'granted') return { ok: true, uebersprungen: 'keine Erlaubnis' };

      const reg = await navigator.serviceWorker.getRegistration();
      const abo = reg ? await reg.pushManager.getSubscription() : null;
      if (!abo) return { ok: true, uebersprungen: 'kein Abo' };

      // Derselbe Weg wie in pushAnmelden: push_abo_speichern legt die Adresse
      // an oder uebernimmt sie (on conflict (endpoint)) und setzt dabei
      // last_seen_at. Ist nichts rotiert, ist der Aufruf ein Nullaufwand.
      const j = abo.toJSON();
      const client = await sb();
      const { error } = await client.rpc('push_abo_speichern', {
        p_endpoint: abo.endpoint,
        p_p256dh:   j.keys && j.keys.p256dh,
        p_auth:     j.keys && j.keys.auth,
        p_geraet:   geraeteName()
      });
      if (error) {
        console.error('[LPR] pushAboAbgleichen:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true, abgeglichen: true };
    } catch(e) {
      console.error('[LPR] pushAboAbgleichen:', e);
      return { ok: false, error: 'Abgleich fehlgeschlagen.' };
    }
  }

  // Haengt der Zuhoerer fuer die Abo-Erneuerung schon? Und was ist danach neu
  // zu zeichnen? Beides steht je Dokument genau einmal — jede Seite laedt ihr
  // eigenes app.js, ein Zustand zwischen Seiten entsteht dadurch nicht.
  let _erneuerungZuhoerer = false;
  let _erneuerungDanach = null;

  /**
   * Auf die Erneuerung des Push-Abos hoeren.
   *
   * Der Push-Dienst darf ein Abo jederzeit austauschen. sw.js faengt das
   * ('pushsubscriptionchange') und meldet { typ: 'push-abo-erneuern' } an alle
   * offenen Fenster. Hoert dort niemand zu, faellt das Geraet still aus der
   * Zustellung — der schlimmste Ausfall, weil er sich nicht meldet: gemerkt
   * wird er erst, wenn sich jemand wundert, dass seit Wochen nichts mehr kam.
   *
   * Steht hier und nicht in der Seite, weil der Vorstand die meiste Zeit in
   * der Sitzwachen-Verwaltung sitzt und nicht im "Mein Bereich". Genau dort
   * traefe ihn die Rotation sonst ungehoert.
   *
   * nachErneuerung: optionale Rueckmeldung, mit der die Seite ihren Kasten
   * neu zeichnet.
   */
  function pushErneuerungBeobachten(nachErneuerung) {
    _erneuerungDanach = typeof nachErneuerung === 'function' ? nachErneuerung : null;
    if (!('serviceWorker' in navigator)) return { ok: false, error: 'Kein Service Worker.' };
    // Der Zuhoerer wird genau EINMAL je Seite angehaengt. Ein zweiter Aufruf
    // — etwa weil die Seite ihren Kasten neu zeichnet — tauscht nur die
    // Rueckmeldung aus, statt einen weiteren Zuhoerer daneben zu stapeln.
    // Sonst liefe bei einer einzigen Erneuerung pushAnmelden mehrfach, und das
    // Geraet meldete sich bei jeder Rotation doppelt an.
    if (_erneuerungZuhoerer) return { ok: true, bereits: true };
    _erneuerungZuhoerer = true;
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (!e.data || e.data.typ !== 'push-abo-erneuern') return;
      // Neu gezeichnet wird in jedem Fall, auch wenn das Anmelden scheitert:
      // dann soll im Kasten stehen, dass Mitteilungen aus sind, statt weiter
      // "eingeschaltet" zu behaupten.
      pushAnmelden().then(() => { if (_erneuerungDanach) _erneuerungDanach(); });
    });
    return { ok: true };
  }

  // ───────────────────────────────────────────────────────
  // AP2 — Vorstand: Sitzwachen Abschluss-/Auszahlungsworkflow
  // Lesen direkt via board-RLS (bookings/claims: is_board()),
  // Statusänderungen ausschließlich über SECURITY-DEFINER-RPCs.
  // ───────────────────────────────────────────────────────

  // Alle Buchungen (board) inkl. aufgelöster Namen. Klinikname kanonisch aus
  // clinic_details.clinic_name (NICHT profiles.full_name = Ansprechperson!).

  // ═══════════════════════════════════════════════════════
  // NACHERFASSUNG VON BUCHUNGEN
  //
  // Das Justizvollzugskrankenhaus bucht telefonisch — die Vereinsseite ist
  // im Justiznetz gesperrt. Der Vorstand traegt diese Dienste hinterher ein.
  // Anders als beim Buchen wird die Person BENANNT und nicht zugeteilt: Wer
  // dort war, steht schon fest.
  // ═══════════════════════════════════════════════════════

  /**
   * Klinik-Konten, an die eine Buchung haengen kann.
   *
   * `haus` fasst die Konten eines Krankenhauses zusammen (linked_clinic_id).
   * `stationPflicht`: Das Haus hat ein Controlling-Konto — dort zaehlt die
   * Station in der Auswertung, ohne sie steht der Dienst unter „ohne Angabe“.
   */
  async function boardKlinikKonten() {
    try {
      const client = await sb();
      const { data, error } = await client
        .from('clinic_details')
        .select('id, clinic_name, department, status, linked_clinic_id, controlling, notify_all_departments')
        .eq('status', 'approved')
        .order('clinic_name');
      if (error) return { ok: false, error: error.message, kliniken: [] };
      const ids = (data || []).map(c => c.id);
      const { data: prof } = ids.length
        ? await client.from('profiles').select('id, full_name').in('id', ids)
        : { data: [] };
      const nameMap = {}; (prof || []).forEach(p => { nameMap[p.id] = p.full_name || ''; });
      // Haeuser mit BZR-Pflicht (JVK). Faellt die Abfrage aus, fehlt nur der
      // Knopf "Person tauschen" — die RPC prueft ohnehin selbst.
      const haeuserIds = [...new Set((data || []).map(c => c.linked_clinic_id).filter(Boolean))];
      const { data: hs } = haeuserIds.length
        ? await client.from('clinics').select('id, bzr_pflicht').in('id', haeuserIds)
        : { data: [] };
      const mitBzr = new Set((hs || []).filter(h => h.bzr_pflicht).map(h => h.id));
      const mitControlling = new Set((data || []).filter(c => c.controlling && c.linked_clinic_id).map(c => c.linked_clinic_id));
      return { ok: true, kliniken: (data || []).map(c => ({
        id: c.id,
        name: c.clinic_name || '(ohne Namen)',
        abteilung: c.department || '',
        person: nameMap[c.id] || '',
        haus: c.linked_clinic_id || c.id,
        controlling: !!c.controlling,
        alleAbteilungen: !!c.notify_all_departments,
        stationPflicht: !!(c.linked_clinic_id && mitControlling.has(c.linked_clinic_id)),
        bzrPflicht: !!(c.linked_clinic_id && mitBzr.has(c.linked_clinic_id))
      })) };
    } catch(e) {
      console.error('[LPR] boardKlinikKonten:', e);
      return { ok: false, error: 'Netzwerkfehler.', kliniken: [] };
    }
  }

  /**
   * Ehrenamtliche samt Stand der BZR-Abfrage.
   *
   * Die Abfrage blockiert das Nachtragen NICHT — wer im JVK war, war dort,
   * und das gehoert dokumentiert. Sie wird angezeigt, damit ein Fehlen
   * auffaellt, statt unbemerkt zu bleiben.
   */
  async function boardEhrenamtlicheMitBzr() {
    try {
      const client = await sb();
      const [pRes, cRes] = await Promise.all([
        client.from('profiles').select('id, full_name, tarif')
              .eq('role', 'volunteer').eq('status', 'approved').order('full_name'),
        client.from('compliance_records').select('user_id, status, valid_until')
              .eq('document_type', 'bzr')
      ]);
      if (pRes.error) return { ok: false, error: pRes.error.message, personen: [] };
      const heute = new Date().setHours(0, 0, 0, 0);
      const bzr = {};
      (cRes.data || []).forEach(r => {
        bzr[r.user_id] = r.status === 'approved'
          && (!r.valid_until || new Date(r.valid_until).setHours(0, 0, 0, 0) >= heute);
      });
      return { ok: true, personen: (pRes.data || []).map(p => ({
        id: p.id,
        name: p.full_name || '(ohne Namen)',
        tarif: p.tarif || 'T2',
        bzr_ok: !!bzr[p.id]
      })) };
    } catch(e) {
      console.error('[LPR] boardEhrenamtlicheMitBzr:', e);
      return { ok: false, error: 'Netzwerkfehler.', personen: [] };
    }
  }

  /** Traegt eine bereits geleistete Buchung nach — ohne Benachrichtigung. */
  // ── Offene Dienste ──────────────────────────────────────────────────────
  // Telefonisch gebuchte Dienste ohne Person liegen in unstaffed_requests mit
  // einem Zustand: offen (Person fehlt noch, keine Luecke), unbesetzt (niemand
  // verfuegbar, zaehlt als Luecke), besetzt (Buchung angelegt). Ein No-Show
  // waere hier falsch: Er verlangt eine eingeteilte Person und senkt deren Ampel.
  // Schreiben darf der Vorstand direkt (Policy unstaffed_board_all), nur das
  // Besetzen laeuft ueber eine Funktion, weil daraus eine Buchung entsteht.

  const OFFEN_GRUENDE = ['no_volunteer', 'short_notice', 'other'];

  /**
   * Legt einen Dienst je Tag von `von` bis `bis` an (beide einschliesslich).
   * status 'offen' oder 'unbesetzt', bei 'unbesetzt' ist grund Pflicht.
   */
  async function boardOffeneDiensteAnlegen({ klinikId, von, bis, schicht, station, notiz, status, grund, benachrichtigen, zeitVon, zeitBis } = {}) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!klinikId || !von) return { ok: false, error: 'Klinik und Datum sind Pflicht.' };
    if (!FEHLBEDARF_SCHICHTEN.includes(schicht)) return { ok: false, error: 'Bitte eine Schicht wählen.' };
    if (!['offen', 'unbesetzt'].includes(status)) return { ok: false, error: 'Unbekannter Zustand.' };
    if (status === 'unbesetzt' && !OFFEN_GRUENDE.includes(grund)) return { ok: false, error: 'Bitte einen Grund wählen.' };
    if (!zeitVon !== !zeitBis) return { ok: false, error: 'Bitte Beginn und Ende angeben.' };

    // Tage aufzaehlen ueber setDate, nicht ueber Millisekunden — sonst wird aus
    // dem Tag nach der Zeitumstellung der Tag davor.
    const tage = [];
    const d = new Date(von + 'T00:00:00');
    const ende = new Date((bis || von) + 'T00:00:00');
    if (isNaN(d) || isNaN(ende) || ende < d) return { ok: false, error: 'Der Zeitraum ist nicht lesbar.' };
    while (d <= ende) {
      tage.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
      d.setDate(d.getDate() + 1);
      if (tage.length > 31) return { ok: false, error: 'Höchstens 31 Tage auf einmal.' };
    }

    try {
      const client = await sb();
      // Ohne Klinikname kein Eintrag — eine Zeile ohne Klinik waere in der
      // Auswertung niemandem zuzuordnen.
      const { data: k, error: kErr } = await client
        .from('clinic_details').select('id, clinic_name, linked_clinic_id').eq('id', klinikId).single();
      if (kErr || !k || !k.clinic_name) return { ok: false, error: 'Die Klinik-Daten konnten nicht geladen werden.' };

      const zeilen = tage.map(t => ({
        reported_by:    s.id,
        source:         'board',
        care_level:     'A',   // Pflichtfeld ohne Bedeutung, siehe meldeFehlbedarf
        clinic_id:      k.linked_clinic_id || null,
        clinic_account: k.id,
        clinic_name:    k.clinic_name,
        requested_date: t,
        shift:          schicht,
        station:        (station || '').trim() || null,
        status,
        reason:         status === 'unbesetzt' ? grund : null,
        notes:          (notiz || '').trim() || null,
        // Wer die Bestaetigung bekommt (Migration BB). Leer = Standardregel.
        benachrichtigen: (benachrichtigen && benachrichtigen.length) ? benachrichtigen : null,
        // Eigene Zeit (Migration BG): beim Besetzen wird daraus die Buchungszeit.
        time_from:      zeitVon || null,
        time_to:        zeitBis || null
      }));
      const { data, error } = await client.from('unstaffed_requests').insert(zeilen).select();
      if (error) return { ok: false, error: error.message };
      // Zuruecklesen: Ein Trigger laeuft vor dem Einfuegen und koennte Werte
      // still veraendern.
      const abweichend = (data || []).filter(r => r.source !== 'board' || r.status !== status);
      if ((data || []).length !== zeilen.length || abweichend.length) {
        console.warn('[LPR] boardOffeneDiensteAnlegen: gespeichert, aber verändert', data);
        return { ok: true, anzahl: (data || []).length,
                 warnung: 'Gespeichert, aber die Datenbank hat Angaben verändert. Bitte die Liste prüfen.' };
      }
      return { ok: true, anzahl: data.length };
    } catch(e) {
      console.error('[LPR] boardOffeneDiensteAnlegen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Offene Dienste bei einem Privatkunden (Migration CR): je Tag eine Zeile in
   * unstaffed_requests mit kunde_id, ohne Klinik-Konto. Erscheint unter
   * "Offene Dienste" in admin-sitzwachen, Besetzen legt einen Kundentermin an.
   */
  async function boardOffeneKundendiensteAnlegen({ kundeId, tage, zeitVon, zeitBis, einsatzort, notiz } = {}) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    if (!kundeId || !Array.isArray(tage) || !tage.length) return { ok: false, error: 'Kunde und Tage sind Pflicht.' };
    if (!zeitVon || !zeitBis) return { ok: false, error: 'Bitte Beginn und Ende angeben.' };
    const h = dienstStunden(zeitVon, zeitBis);
    if (!(h > 0) || h > 12) return { ok: false, error: 'Die Dauer muss zwischen 0 und 12 Stunden liegen.' };
    try {
      const client = await sb();
      const { data: k, error: kErr } = await client
        .from('kunden').select('id, name, aktiv').eq('id', kundeId).single();
      if (kErr || !k) return { ok: false, error: 'Kunde nicht gefunden.' };
      if (!k.aktiv) return { ok: false, error: 'Dieser Kunde ist stillgelegt.' };
      // Einsatzort aus dem Formular, sonst wie beim letzten Termin dieses Kunden
      // (z. B. die Einrichtung).
      let station = (einsatzort || '').trim().slice(0, 120) || null;
      if (!station) {
        const { data: letzte } = await client.from('bookings').select('station')
          .eq('kunde_id', kundeId).not('station', 'is', null).order('date', { ascending: false }).limit(1);
        station = (letzte && letzte[0] && letzte[0].station) || null;
      }
      const [vh, vm] = String(zeitVon).split(':').map(Number);
      const zeilen = tage.map(t => ({
        reported_by:    s.id,
        source:         'board',
        care_level:     'A',
        clinic_id:      null,
        clinic_account: null,
        clinic_name:    'Privat: ' + k.name,
        kunde_id:       k.id,
        requested_date: t,
        shift:          (vh * 60 + (vm || 0) + h * 60 > 24 * 60) ? 'night' : dienstSchicht(zeitVon),
        station,
        status:         'offen',
        reason:         null,
        notes:          (notiz || '').trim().slice(0, 500) || null,
        time_from:      zeitVon,
        time_to:        zeitBis
      }));
      const { data, error } = await client.from('unstaffed_requests').insert(zeilen).select();
      if (error) return { ok: false, error: error.message };
      return { ok: true, anzahl: (data || []).length, dienste: data || [] };
    } catch(e) {
      console.error('[LPR] boardOffeneKundendiensteAnlegen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Bleibt fuer die Option "niemand verfuegbar" im Nachtragen-Dialog.
  async function boardFehlbedarfNachtragen({ klinikId, datum, schicht, station, grund, notiz } = {}) {
    return boardOffeneDiensteAnlegen({ klinikId, von: datum, bis: datum, schicht, station, notiz,
                                       status: 'unbesetzt', grund });
  }

  /** Offene und unbesetzte Dienste ab `tageZurueck` Tagen vor heute. */
  async function boardOffeneDienste(tageZurueck = 14) {
    try {
      const ab = new Date(); ab.setDate(ab.getDate() - tageZurueck);
      const abIso = ab.getFullYear() + '-' + String(ab.getMonth() + 1).padStart(2, '0') + '-' + String(ab.getDate()).padStart(2, '0');
      const { data, error } = await (await sb())
        .from('unstaffed_requests')
        .select('*')
        .in('status', ['offen', 'unbesetzt'])
        .gte('requested_date', abIso)
        .order('requested_date', { ascending: true })
        .order('shift', { ascending: true });
      if (error) return { ok: false, error: error.message, dienste: [] };
      return { ok: true, dienste: data || [] };
    } catch(e) {
      console.error('[LPR] boardOffeneDienste:', e);
      return { ok: false, error: 'Netzwerkfehler.', dienste: [] };
    }
  }

  /** offen <-> unbesetzt. Bei 'unbesetzt' ist grund Pflicht, bei 'offen' faellt er weg. */
  async function boardOffenerDienstStatus(id, status, grund) {
    if (!['offen', 'unbesetzt'].includes(status)) return { ok: false, error: 'Unbekannter Zustand.' };
    if (status === 'unbesetzt' && !OFFEN_GRUENDE.includes(grund)) return { ok: false, error: 'Bitte einen Grund wählen.' };
    try {
      const { data, error } = await (await sb())
        .from('unstaffed_requests')
        .update({ status, reason: status === 'unbesetzt' ? grund : null,
                  status_geaendert_am: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (error) return { ok: false, error: error.message };
      if (!data || data.status !== status) return { ok: false, error: 'Die Änderung wurde nicht übernommen.' };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] boardOffenerDienstStatus:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function boardOffenerDienstLoeschen(id) {
    try {
      const { data, error } = await (await sb())
        .from('unstaffed_requests').delete().eq('id', id).select('id');
      if (error) return { ok: false, error: error.message };
      // RLS loescht still nichts, statt einen Fehler zu werfen — deshalb zaehlen.
      if (!data || !data.length) return { ok: false, error: 'Der Eintrag wurde nicht gelöscht.' };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] boardOffenerDienstLoeschen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Aus dem offenen Dienst wird eine Buchung. Benachrichtigung wie online gebucht.
   * Mit kundeId: offener Dienst bei einem Privatkunden (Migration CR), eigene Funktion.
   */
  async function boardOffenenDienstBesetzen(id, volunteerId, kundeId) {
    try {
      const fn = kundeId ? 'board_offenen_kundendienst_besetzen' : 'board_offenen_dienst_besetzen';
      const { data, error } = await (await sb())
        .rpc(fn, { p_request: id, p_volunteer: volunteerId });
      if (error) return { ok: false, error: error.message };
      return { ok: true, bookingId: data };
    } catch(e) {
      console.error('[LPR] boardOffenenDienstBesetzen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: Person einer offenen JVK-Buchung tauschen (Migration BF).
   * Die alte Buchung wird still abgesagt, die neue meldet der Klinik
   * „Ersatz bestätigt" und der neuen Person ihren Dienst.
   */
  async function boardBuchungTauschen(bookingId, volunteerId, grund) {
    try {
      const { data, error } = await (await sb()).rpc('board_buchung_tauschen', {
        p_booking: bookingId, p_volunteer: volunteerId,
        p_grund: String(grund || '').trim() || null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, bookingId: data };
    } catch(e) {
      console.error('[LPR] boardBuchungTauschen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * VORSTAND: eigene Dienstzeit einer Klinikbuchung (Migration BG).
   * Beide leer = zurueck auf die Schicht. Die Pauschale wird anteilig.
   */
  async function boardBuchungZeit(bookingId, von, bis) {
    try {
      const { error } = await (await sb()).rpc('board_buchung_zeit', {
        p_booking: bookingId, p_von: von || null, p_bis: bis || null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] boardBuchungZeit:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Eigene Dienstzeit einer Buchung als { von, bis, stunden, text } — oder
   * null, dann gilt die Schicht. Termine beim Kunden sind etwas anderes und
   * haben ihre eigene Anzeige.
   */
  function dienstZeit(b) {
    if (!b || b.shift === 'termin' || !b.beginn_zeit || !b.stunden_geplant) return null;
    const von = String(b.beginn_zeit).slice(0, 5);
    const [h, m] = von.split(':').map(Number);
    const stunden = Number(b.stunden_geplant);
    const min = (h * 60 + m + Math.round(stunden * 60)) % (24 * 60);
    const bis = String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
    return { von, bis, stunden, text: von + '–' + bis };
  }

  /** Dauer zwischen zwei Uhrzeiten "HH:MM" in Stunden, ueber Mitternacht hinweg. */
  function dienstStunden(von, bis) {
    if (!von || !bis) return null;
    const [a, b] = [von, bis].map(t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; });
    const d = (b - a + 24 * 60) % (24 * 60) || 24 * 60;
    return Math.round(d / 60 * 100) / 100;
  }

  /** Schicht, in die eine Beginnzeit faellt — wie public.dienst_schicht. */
  function dienstSchicht(von) {
    const [h] = String(von || '').split(':').map(Number);
    if (h >= 6 && h < 14) return 'morning';
    if (h >= 14 && h < 22) return 'afternoon';
    return 'night';
  }

  /**
   * VORSTAND: Station und Empfaenger einer Klinikbuchung korrigieren
   * (Migration BB). Bei vergangenen Diensten geht keine Mail raus, bei
   * kuenftigen meldet ein Stationswechsel die Aenderung wie gewohnt.
   * benachrichtigen leer = Standardregel (buchendes Konto + gleiche Abteilung).
   */
  async function boardBuchungAngaben(bookingId, { station, benachrichtigen } = {}) {
    try {
      const { error } = await (await sb()).rpc('board_buchung_angaben', {
        p_booking: bookingId,
        p_station: String(station || '').trim() || null,
        p_benachrichtigen: (benachrichtigen && benachrichtigen.length) ? benachrichtigen : null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] boardBuchungAngaben:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Muss das buchende Konto (bzw. sein Haus) eine Station angeben? */
  async function klinikStationPflicht() {
    try {
      const { data, error } = await (await sb()).rpc('klinik_station_pflicht');
      if (error) return false;
      return !!data;
    } catch(e) { return false; }
  }

  async function boardBuchungNachtragen(payload) {
    if (!payload || !payload.clinic_id || !payload.volunteer_id || !payload.date || !payload.shift) {
      return { ok: false, error: 'Klinik, Person, Datum und Schicht sind Pflicht.' };
    }
    try {
      const { data, error } = await (await sb()).rpc('board_buchung_nachtragen', {
        p_clinic:    payload.clinic_id,
        p_volunteer: payload.volunteer_id,
        p_date:      payload.date,
        p_shift:     payload.shift,
        p_station:   payload.station || null,
        p_notes:     payload.notes   || null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, booking_id: data };
    } catch(e) {
      console.error('[LPR] boardBuchungNachtragen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function adminListBookings(fromDate, toDate) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', bookings: [] };
    try {
      const client = await sb();
      let q = client.from('bookings')
        .select('id, volunteer_id, clinic_id, date, shift, hours, compensation_eur, status, completed_at, late_cancellation, patient_room, patient_flags, patient_notes, patient_count, cancellation_reason, cancelled_at, cancelled_by_user_id, station, benachrichtigen, nachgetragen, beginn_zeit, stunden_geplant, kunde_id')
        .order('date', { ascending: false });
      if (fromDate) q = q.gte('date', fromDate);
      if (toDate)   q = q.lte('date', toDate);
      const { data: bks, error } = await q;
      if (error) return { ok: false, error: error.message, bookings: [] };
      const rows = bks || [];
      const volIds = [...new Set(rows.map(b => b.volunteer_id).filter(Boolean))];
      const cliIds = [...new Set(rows.map(b => b.clinic_id).filter(Boolean))];
      const [profRes, cdRes] = await Promise.all([
        volIds.length ? client.from('profiles').select('id, full_name').in('id', volIds) : Promise.resolve({ data: [] }),
        cliIds.length ? client.from('clinic_details').select('id, clinic_name').in('id', cliIds) : Promise.resolve({ data: [] })
      ]);
      const volMap = {}; (profRes.data || []).forEach(p => { volMap[p.id] = p.full_name; });
      const cliMap = {}; (cdRes.data  || []).forEach(c => { cliMap[c.id] = c.clinic_name; });
      return { ok: true, bookings: rows.map(b => ({
        ...b,
        volunteer_name: volMap[b.volunteer_id] || '—',
        clinic_name:    cliMap[b.clinic_id]    || (b.kunde_id ? 'Privatauftrag' : '—')
      })) };
    } catch(e) {
      console.error('[LPR] adminListBookings:', e);
      return { ok: false, error: 'Netzwerkfehler.', bookings: [] };
    }
  }

  // Alle Anträge (board) inkl. Antragsteller-Name.
  async function adminListClaims() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.', claims: [] };
    try {
      const client = await sb();
      const { data, error } = await client.from('claims')
        .select('id, user_id, source_type, booking_id, trip_id, amount, amount_breakdown, period_start, period_end, status, submitted_at, approved_at, paid_at, pauschale_art, beleg_nr, notes, rejected_reason, submitted_to_payroll_at, intake_mail_at, payout_mail_at, kind, auslage_art, nachweis_pfad, mitfahrer_ids, erfasst_von, taetigkeit, zweck, ort, zahlweg, auszahlung_am, anderweitig_cents, freibetrag_jahr, nicht_steuerfrei_cents')
        .order('submitted_at', { ascending: false, nullsFirst: false });
      if (error) return { ok: false, error: error.message, claims: [] };
      const rows = data || [];
      const uids = [...new Set(rows.map(c => c.user_id).filter(Boolean))];
      const tids = [...new Set(rows.map(c => c.trip_id).filter(Boolean))];
      const [profRes, tripRes] = await Promise.all([
        uids.length ? client.from('profiles').select('id, full_name').in('id', uids) : Promise.resolve({ data: [] }),
        tids.length ? client.from('trips').select('id, title').in('id', tids) : Promise.resolve({ data: [] })
      ]);
      const nameMap = {}; (profRes.data || []).forEach(p => { nameMap[p.id] = p.full_name; });
      const tripMap = {}; (tripRes.data || []).forEach(t => { tripMap[t.id] = t.title; });
      return { ok: true, claims: rows.map(c => ({ ...c, user_name: nameMap[c.user_id] || '—', trip_title: tripMap[c.trip_id] || null })) };
    } catch(e) {
      console.error('[LPR] adminListClaims:', e);
      return { ok: false, error: 'Netzwerkfehler.', claims: [] };
    }
  }

  // Zu einer Menge von Buchungen: welche Antraege (claims) haengen daran?
  // Fuer admin-sitzwachen.html, damit dort je Dienst sichtbar ist, ob schon
  // abgerechnet wurde — bearbeitet wird ausschliesslich in
  // admin-auszahlungen.html, sonst gaebe es zwei Wahrheiten darueber, ob ein
  // Antrag freigegeben ist. Eine Abfrage fuer alle IDs statt eine je Zeile.
  async function adminClaimsFuerBuchungen(bookingIds) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', claims: [] };
    const ids = (bookingIds || []).filter(Boolean);
    if (!ids.length) return { ok: true, claims: [] };
    try {
      const { data, error } = await (await sb())
        .from('claims')
        .select('id, booking_id, status, amount, paid_at, beleg_nr')
        .in('booking_id', ids);
      if (error) return { ok: false, error: error.message, claims: [] };
      return { ok: true, claims: data || [] };
    } catch(e) {
      console.error('[LPR] adminClaimsFuerBuchungen:', e);
      return { ok: false, error: 'Netzwerkfehler.', claims: [] };
    }
  }

  // Zu einer Menge von Anmeldungen (trip_signups): welche Auslagen (claims mit
  // kind='auslage') haengen daran? Fuer admin-reisen.html, damit dort je
  // Anmeldung sichtbar ist, was zusaetzlich zur Pauschale erfasst wurde — die
  // Pauschalen-Uebersicht (admin_pauschale_overview) zaehlt Auslagen bewusst
  // NICHT mit, weil sie nicht gegen den Uebungsleiterfreibetrag laufen (§ 3
  // Nr. 50 statt § 3 Nr. 26 EStG). Bearbeitet wird ausschliesslich in
  // admin-auszahlungen.html. Eine Abfrage fuer alle IDs statt eine je Zeile.
  async function adminAuslagenFuerAnmeldungen(signupIds) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', claims: [] };
    const ids = (signupIds || []).filter(Boolean);
    if (!ids.length) return { ok: true, claims: [] };
    try {
      const { data, error } = await (await sb())
        .from('claims')
        .select('id, trip_signup_id, status, amount, paid_at')
        .eq('kind', 'auslage')
        .in('trip_signup_id', ids);
      if (error) return { ok: false, error: error.message, claims: [] };
      return { ok: true, claims: data || [] };
    } catch(e) {
      console.error('[LPR] adminAuslagenFuerAnmeldungen:', e);
      return { ok: false, error: 'Netzwerkfehler.', claims: [] };
    }
  }

  // Holt den eingefrorenen Auszahlungsbeleg eines einzelnen Antrags. Bewusst
  // nicht in adminListClaims mitgeladen: das Dokument ist mehrere Kilobyte gross
  // und wird nur beim Hinsehen gebraucht.
  async function getClaimBeleg(claimId) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    try {
      const { data, error } = await (await sb())
        .from('claims').select('id, beleg_nr, beleg_html, status').eq('id', claimId).maybeSingle();
      if (error) return { ok: false, error: error.message };
      if (!data) return { ok: false, error: 'Antrag nicht gefunden.' };
      return { ok: true, claim: data };
    } catch(e) {
      console.error('[LPR] getClaimBeleg:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  function _rpcRow(data) { return Array.isArray(data) ? data[0] : data; }

  async function adminSetBookingStatus(bookingId, status, hours, completedAt) {
    try {
      const client = await sb();
      const { data, error } = await client.rpc('admin_set_booking_status', {
        p_booking_id: bookingId, p_status: status,
        p_hours: (hours ?? null), p_completed_at: (completedAt ?? null)
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, booking: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] adminSetBookingStatus:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function adminSetClaimStatus(claimId, status, reason) {
    try {
      const client = await sb();
      const { data, error } = await client.rpc('admin_set_claim_status', {
        p_claim_id: claimId, p_status: status, p_reason: (reason || null)
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, claim: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] adminSetClaimStatus:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Ruft claim-mails direkt auf, mit force: die Function ueberspringt dann den
  // gesetzten Zeitstempel. Fuer den Fall, dass ein Versand still gescheitert ist.
  async function resendClaimMail(claimId) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    try {
      const { data, error } = await (await sb())
        .functions.invoke('claim-mails', { body: { claim_id: claimId, force: true } });
      if (error) return { ok: false, error: error.message };
      // Die Function antwortet bewusst IMMER mit 200 (sonst wiederholt der
      // Webhook und die Mail geht doppelt raus). Der Erfolg steht deshalb im
      // Rumpf: ok=false plus fehler. Wer nur auf data.error prueft, meldet
      // "verschickt", wo nichts rausging.
      if (data && data.ok === false) return { ok: false, error: data.fehler || data.error || 'Versand fehlgeschlagen.' };
      if (data && data.error) return { ok: false, error: data.error };
      const raus = (data && data.sent) || [];
      if (!raus.length) return { ok: false, error: data && data.hinweis ? data.hinweis : 'Zu diesem Antrag war nichts zu verschicken.' };
      return { ok: true, sent: raus };
    } catch(e) {
      console.error('[LPR] resendClaimMail:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Vorstand: erfasst eine Auslage (§ 3 Nr. 50 EStG) für ein Mitglied.
   *
   * Der Antrag entsteht direkt als 'approved' und nicht als 'submitted': der
   * Vorstand trägt hier nur ein, was er ohnehin genehmigt hätte — eine
   * anschließende Freigabe wäre dieselbe Person am selben Vorgang. Die
   * Zahlungsanweisung an finanzen@ folgt automatisch über den Webhook, genau
   * wie bei einer freigegebenen Pauschale.
   *
   * pauschale_art bleibt leer. Eine Auslage hat keine — der Freibetragsfilter
   * in der Vorstandsliste und der Beleg verlassen sich darauf, dass kind und
   * pauschale_art nicht gleichzeitig gesetzt sind.
   *
   * Gerechnet wird im Dialog (admin-sitzwachen.html), hier wird geschrieben.
   * Nachgeschlagen werden trotzdem user_id, Anmeldestatus und Reisezeitraum:
   * die kommen aus der Datenbank statt aus dem Formular, damit ein Antrag
   * nicht an einer unbestätigten oder fremden Anmeldung landet.
   *
   * payload: { trip_signup_id, auslage_art, amount_cents, amount_breakdown,
   *            mitfahrer_ids, notes }
   */
  async function adminCreateAuslageClaim(payload) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const p = payload || {};
    if (p.auslage_art !== 'anreise' && p.auslage_art !== 'beleg') {
      return { ok: false, error: 'Unbekannte Art der Auslage.' };
    }
    if (!p.trip_signup_id) return { ok: false, error: 'Bitte eine Person mit bestätigter Anmeldung auswählen.' };
    const cents = Math.round(Number(p.amount_cents));
    if (!Number.isFinite(cents) || cents <= 0) return { ok: false, error: 'Betrag fehlt oder ist ungültig.' };
    try {
      const client = await sb();
      // claims_source_chk verlangt zu source_type='trip' eine Anmeldung —
      // deshalb hängt auch eine Auslage immer an einem trip_signup, und nur an
      // einem bestätigten: wer nicht mitgefahren ist, hatte keine Anreise.
      const { data: signup, error: suErr } = await client
        .from('trip_signups')
        .select('id, user_id, status, trips(start_date, end_date)')
        .eq('id', p.trip_signup_id)
        .maybeSingle();
      if (suErr) return { ok: false, error: 'Anmeldung konnte nicht geladen werden: ' + suErr.message };
      if (!signup) return { ok: false, error: 'Anmeldung nicht gefunden.' };
      if (signup.status !== 'confirmed') {
        return { ok: false, error: 'Die Anmeldung ist nicht bestätigt (Status: ' + signup.status + ').' };
      }
      const trip = signup.trips || {};
      const jetzt = new Date().toISOString();
      const mitfahrer = Array.isArray(p.mitfahrer_ids) ? p.mitfahrer_ids.filter(Boolean) : [];
      // Belege VOR dem Einfügen hochladen (Antrags-ID aus dem Browser): die
      // Zahlungsanweisung geht beim INSERT raus und soll sie schon sehen.
      const files = Array.from(p.files || []);
      const id = crypto.randomUUID();
      let pfade = [];
      if (files.length) {
        const up = await uploadAuslageBelege(id, files);
        pfade = up.pfade || [];
        if (!up.ok) {
          if (pfade.length) await client.storage.from(AUSLAGEN_BUCKET).remove(pfade);
          return { ok: false, error: up.error };
        }
      }
      const { data: claim, error: insErr } = await client
        .from('claims')
        .insert({
          id,
          user_id: signup.user_id,
          kind: 'auslage',
          auslage_art: p.auslage_art,
          source_type: 'trip',
          trip_signup_id: signup.id,
          // claims.amount steht in Euro, gerechnet wird im Dialog in Cent.
          amount: cents / 100,
          amount_breakdown: Array.isArray(p.amount_breakdown) ? p.amount_breakdown : [],
          period_start: trip.start_date || null,
          period_end: trip.end_date || null,
          status: 'approved',
          // Ohne submitted_at stünde der Antrag in der nach Eingang sortierten
          // Vorstandsliste ganz unten und ohne Datum.
          submitted_at: jetzt,
          approved_at: jetzt,
          pauschale_art: null,
          mitfahrer_ids: (p.auslage_art === 'anreise' && mitfahrer.length) ? mitfahrer : null,
          notes: (p.notes || '').trim() || null
        })
        .select()
        .single();
      if (insErr) {
        if (pfade.length) await client.storage.from(AUSLAGEN_BUCKET).remove(pfade);
        return { ok: false, error: 'Auslage konnte nicht gespeichert werden: ' + insErr.message };
      }
      return { ok: true, claim, belege: pfade.length };
    } catch(e) {
      console.error('[LPR] adminCreateAuslageClaim:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Vereinsauslagen und Belege ─────────────────────────────────────────
  // Eine Vereinsauslage (claims.source_type = 'verein') ersetzt eine Ausgabe,
  // die jemand für den Verein vorgestreckt hat — ohne Reise-Anmeldung, die
  // Reise ist nur optionaler Anlass (claims.trip_id). Belege liegen im
  // privaten Bucket unter <claim-id>/, lesen dürfen Vorstand und
  // Kassenprüfung.
  const AUSLAGEN_BUCKET = 'auslagen-belege';
  const BELEG_TYPEN = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif' };
  const BELEG_MAX_BYTES = 10 * 1024 * 1024;

  /** Prüft eine Belegdatei. {ok, ext, typ} oder {ok:false, error}. */
  function pruefeBelegDatei(file) {
    if (!file) return { ok: false, error: 'Keine Datei.' };
    if (file.size > BELEG_MAX_BYTES) return { ok: false, error: '„' + file.name + '“ ist größer als 10 MB.' };
    let ext = String(file.name || '').split('.').pop().toLowerCase();
    if (!BELEG_TYPEN[ext]) ext = Object.keys(BELEG_TYPEN).find(k => BELEG_TYPEN[k] === file.type) || '';
    if (!BELEG_TYPEN[ext]) return { ok: false, error: '„' + file.name + '“: bitte PDF, JPG, PNG oder HEIC.' };
    return { ok: true, ext: ext === 'jpeg' ? 'jpg' : ext, typ: BELEG_TYPEN[ext] };
  }

  // Dateiname für den Speicher: lesbar, aber ohne Zeichen, die Storage-Pfade
  // ablehnen (Umlaute, Leerzeichen, Klammern).
  function _belegName(file, ext, i) {
    const stamm = String(file.name || 'beleg').replace(/\.[^.]*$/, '')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'beleg';
    return Date.now() + '-' + i + '-' + stamm + '.' + ext;
  }

  /** Lädt Belege nach auslagen-belege/<claimId>/ (Vorstand). {ok, pfade} oder {ok:false, error, pfade}. */
  async function uploadAuslageBelege(claimId, files) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', pfade: [] };
    return _belegeHochladen(claimId, files);
  }

  // Ohne Rollenprüfung: Mitglieder dürfen in den Ordner ihres eigenen
  // Entwurfs bzw. eingereichten Antrags ablegen, der Vorstand überall — das
  // entscheidet die Speicher-Policy, nicht der Browser.
  async function _belegeHochladen(claimId, files) {
    const liste = Array.from(files || []);
    for (const f of liste) { const p = pruefeBelegDatei(f); if (!p.ok) return { ok: false, error: p.error, pfade: [] }; }
    const pfade = [];
    try {
      const bucket = (await sb()).storage.from(AUSLAGEN_BUCKET);
      for (let i = 0; i < liste.length; i++) {
        const p = pruefeBelegDatei(liste[i]);
        const pfad = claimId + '/' + _belegName(liste[i], p.ext, i);
        const up = await bucket.upload(pfad, liste[i], { upsert: false, contentType: p.typ });
        if (up.error) return { ok: false, error: 'Hochladen von „' + liste[i].name + '“ fehlgeschlagen: ' + up.error.message, pfade };
        pfade.push(pfad);
      }
      return { ok: true, pfade };
    } catch(e) {
      console.error('[LPR] uploadAuslageBelege:', e);
      return { ok: false, error: 'Netzwerkfehler beim Hochladen.', pfade };
    }
  }

  /** Belege eines Antrags: [{pfad, name, groesse}]. Vorstand und Kassenprüfung. */
  async function listAuslageBelege(claimId) {
    try {
      const { data, error } = await (await sb()).storage.from(AUSLAGEN_BUCKET)
        .list(claimId, { limit: 100, sortBy: { column: 'name', order: 'asc' } });
      if (error) return { ok: false, error: error.message, belege: [] };
      return { ok: true, belege: (data || []).filter(o => o.name && o.id).map(o => ({
        pfad: claimId + '/' + o.name,
        name: o.name.replace(/^\d+-\d+-/, ''),
        groesse: (o.metadata && o.metadata.size) || null
      })) };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', belege: [] }; }
  }

  /** Anzahl Belege je Antrag für viele Anträge auf einmal: {claimId: n}. */
  async function zaehleAuslageBelege(claimIds) {
    const ids = [...new Set((claimIds || []).filter(Boolean))];
    const zahl = {};
    if (!ids.length) return zahl;
    try {
      const bucket = (await sb()).storage.from(AUSLAGEN_BUCKET);
      await Promise.all(ids.map(async id => {
        const { data, error } = await bucket.list(id, { limit: 100 });
        zahl[id] = error ? null : (data || []).filter(o => o.name && o.id).length;
      }));
    } catch(e) { console.error('[LPR] zaehleAuslageBelege:', e); }
    return zahl;
  }

  /** Signierter Link (5 Minuten) auf einen Beleg. */
  async function auslageBelegUrl(pfad) {
    try {
      const { data, error } = await (await sb()).storage.from(AUSLAGEN_BUCKET).createSignedUrl(pfad, 300);
      if (error || !data) return { ok: false, error: error ? error.message : 'Kein Link erhalten.' };
      return { ok: true, url: data.signedUrl };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Beleg löschen — nur Vorstand, nur solange der Antrag nicht ausgezahlt ist (Policy). */
  async function deleteAuslageBeleg(pfad) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    try {
      const { data, error } = await (await sb()).storage.from(AUSLAGEN_BUCKET).remove([pfad]);
      if (error) return { ok: false, error: error.message };
      // Storage meldet bei einer verweigerten Löschung keinen Fehler, sondern
      // eine leere Liste — sonst stünde „gelöscht“ da, und die Datei bleibt.
      if (!data || !data.length) return { ok: false, error: 'Nicht gelöscht: nach der Auszahlung bleiben Belege stehen.' };
      return { ok: true };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Freigegebene Mitglieder (ohne Klinik-Konten) für die Auswahl beim Erfassen. */
  // ═══ Ehrenamtspauschale (§ 3 Nr. 26a EStG), seit 17.11.2026 ═══
  //
  // Eine Auszahlung fuer eine unterstuetzende Taetigkeit ohne Einsatz
  // (Flyer, Orga, Buerohilfe) ist ein normaler Antrag mit source_type
  // 'taetigkeit'. Die Datenbank (Trigger claims_taetigkeit_pruefen) prueft
  // Vorstandsrecht, Vorstandssperre, Freigabe und Freibetrag und hat das letzte
  // Wort; die Vorschau im Formular rechnet ehrenamtspauschale.js.

  /** Jahresfreibetraege aus steuer_freibetraege (fuer alle Angemeldeten lesbar). */
  async function steuerFreibetraege() {
    try {
      const { data, error } = await (await sb()).from('steuer_freibetraege')
        .select('vorschrift, ab_jahr, betrag_cents, quelle, freigabe_sonja_am, freigabe_sonja_von')
        .order('vorschrift').order('ab_jahr');
      if (error) return { ok: false, error: error.message, werte: [] };
      return { ok: true, werte: data || [] };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', werte: [] }; }
  }

  /** Freigegebene Fassungen der Belegtexte (beleg_freigaben). */
  async function belegFreigaben() {
    try {
      const { data, error } = await (await sb()).from('beleg_freigaben')
        .select('variante, fassung, freigabe_sonja_am, freigabe_sonja_von');
      if (error) return { ok: false, error: error.message, fassungen: [] };
      return { ok: true, fassungen: data || [] };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', fassungen: [] }; }
  }

  /**
   * Freigabe setzen (an = true) oder zuruecknehmen. Wer freigeben darf, prueft
   * die Datenbank (app_settings 'steuer.freigabe_profil'); Person und Zeit
   * stempelt sie selbst.
   * ziel: { tabelle: 'steuer_freibetraege', vorschrift, ab_jahr }
   *    oder { tabelle: 'beleg_freigaben', variante, fassung }
   */
  async function steuerFreigabe(ziel, an) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const wert = { freigabe_sonja_am: an ? new Date().toISOString() : null };
    try {
      const client = await sb();
      let res;
      if (ziel.tabelle === 'steuer_freibetraege') {
        res = await client.from('steuer_freibetraege').update(wert)
          .eq('vorschrift', ziel.vorschrift).eq('ab_jahr', ziel.ab_jahr).select().single();
      } else if (ziel.tabelle === 'vertrag_werte') {
        res = await client.from('vertrag_werte').update(wert)
          .eq('schluessel', ziel.schluessel).select().single();
      } else if (ziel.tabelle === 'beleg_freigaben') {
        res = await client.from('beleg_freigaben')
          .upsert({ variante: ziel.variante, fassung: ziel.fassung, ...wert }, { onConflict: 'variante,fassung' })
          .select().single();
      } else return { ok: false, error: 'Unbekannte Freigabe.' };
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, zeile: res.data };
    } catch(e) {
      console.error('[LPR] steuerFreigabe:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Vertrag vor Ort (Migration CA, 24.11.2026) ───────────────────────────
  // Board-only. In der Datenbank stehen nur Nummern, Eckdaten und Status —
  // nie Namen, Adressen, Unterschriften oder PDFs. Deshalb nimmt keine dieser
  // Funktionen Personendaten entgegen.

  /** Werte (Preise, Steuerkonto) und Stand der Freigaben. */
  async function vertragVorortWerte() {
    try {
      const client = await sb();
      const [w, g] = await Promise.all([
        client.from('vertrag_werte').select('schluessel, bezeichnung, stunden, betrag_cents, regel_von, regel_bis, prozent, steuer_konto, fassung, freigabe_sonja_am, freigabe_sonja_von, freigabe_vermerk'),
        client.rpc('vertrag_vorort_gate')
      ]);
      if (w.error) return { ok: false, error: w.error.message };
      if (g.error) return { ok: false, error: g.error.message };
      return { ok: true, zeilen: w.data || [], gate: g.data || {} };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Nummern reservieren: art 'kv' (nur KV-Nr.) oder 'vertrag' (Vertrags-, KV- und Fall-Nr.).
   * Mit vorgaenger (Vertrags-Nr. eines versendeten Vertrags, Migration CP): Folgevertrag mit
   * dessen Fall-Nr.; die Antwort traegt dann vorgaenger { letzte_nacht, kv_nr, kv_datum, … }.
   */
  async function vertragVorortReservieren(art, vorgaenger) {
    try {
      const { data, error } = await (await sb()).rpc('vertrag_vorort_reservieren', { p_art: art, p_vorgaenger: vorgaenger || null });
      if (error) return { ok: false, error: error.message };
      return { ok: true, vorgang: data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Preise dieses Auftrags speichern (Cent je Dienstart + zusatzstunde). Antwort: frei = versandbereit. */
  async function vertragVorortKonditionen(id, konditionen) {
    try {
      const { data, error } = await (await sb()).rpc('vertrag_vorort_konditionen', { p_id: id, p_konditionen: konditionen });
      if (error) return { ok: false, error: error.message };
      return { ok: true, frei: !!(data && data.frei) };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Abweichende Preise dieses Auftrags freigeben (jedes Vorstandsmitglied, gestempelt). */
  async function vertragVorortKonditionenFreigeben(id) {
    try {
      const { data, error } = await (await sb()).rpc('vertrag_vorort_konditionen_freigeben', { p_id: id });
      if (error) return { ok: false, error: error.message };
      return { ok: data === true, error: data === true ? null : 'Vorgang ist nicht mehr offen.' };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Versendete Vertraege, deren Unterschrift (Scan) oder Annahme-Mail noch aussteht. */
  async function vertragVorortOffen() {
    try {
      const { data, error } = await (await sb()).from('vertraege_vorort')
        .select('id, vertrags_nr, fall_nr, abschluss, erste_nacht, letzte_nacht, versendet_am')
        .eq('status', 'versendet').in('abschluss', ['scan', 'email']).is('angenommen_am', null)
        .order('versendet_am', { ascending: false });
      if (error) return { ok: false, error: error.message };
      return { ok: true, liste: data || [] };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Eingang der unterschriebenen Rueckmeldung bzw. der Annahme-Mail vermerken (der Scan selbst bleibt im Postfach). */
  async function vertragVorortAngenommen(id) {
    try {
      const { data, error } = await (await sb()).rpc('vertrag_vorort_angenommen', { p_id: id });
      if (error) return { ok: false, error: error.message };
      return { ok: data === true, error: data === true ? null : 'Nicht möglich (schon vermerkt?).' };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Reservierten oder gescheiterten Vorgang verwerfen (nicht nach dem Versand). */
  async function vertragVorortVerwerfen(id) {
    try {
      const { data, error } = await (await sb()).rpc('vertrag_vorort_verwerfen', { p_id: id });
      if (error) return { ok: false, error: error.message };
      return { ok: true, verworfen: data === true };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Aufruf der Function vertrag-versenden. body.aktion: 'stand' | 'senden' |
   * 'sperre_loesen'. Beim Senden traegt body PDF, Adresse und Mailtext — sie
   * gehen nur an die Function, nie in eine Tabelle, und werden hier nicht geloggt.
   */
  async function vertragVorortFunktion(body) {
    try {
      const { data, error } = await (await sb()).functions.invoke('vertrag-versenden', { body });
      if (error) {
        let j = null;
        try { j = error.context && typeof error.context.json === 'function' ? await error.context.json() : null; } catch(e) {}
        return Object.assign({ ok: false, status: 'fehler', fehler: (j && (j.fehler || j.error)) || error.message }, j || {}, { ok: false });
      }
      return data || { ok: false, fehler: 'Keine Antwort.' };
    } catch(e) { return { ok: false, status: 'fehler', fehler: 'Netzwerkfehler.' }; }
  }

  /** Stand eines Vorgangs (fuer den Versand-Check vor einem zweiten Versuch). */
  async function vertragVorortStand(id) {
    try {
      const { data, error } = await (await sb()).from('vertraege_vorort')
        .select('id, art, status, kv_nr, vertrags_nr, fall_nr, versendet_am, versand_sperre_am, fehler, konditionen, konditionen_frei_am')
        .eq('id', id).maybeSingle();
      if (error) return { ok: false, error: error.message };
      return { ok: true, vorgang: data };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * Ehrenamtspauschale anlegen. payload: { user_id, amount_cents,
   * period_start, period_end, taetigkeit, zweck, ort, zahlweg, auszahlung_am,
   * anderweitig_cents, ueberschreitung_bestaetigt, notes }.
   *
   * Entsteht wie eine Vereinsauslage direkt als „freigegeben“ — der Vorstand
   * erfasst, was er beschlossen hat. Danach geht die Zahlungsanweisung an
   * finanzen@ wie bei jeder Auszahlung; die Belegnummer kommt erst mit
   * „Als ausgezahlt markieren“.
   */
  /**
   * VORSTAND (Migration CL): Pauschalen-Antrag nachtraeglich einer
   * Reise-Zuteilung derselben Person zuordnen. Die Herkunft wird Reise, die
   * Buchung faellt weg; die Pauschalen-Uebersicht zaehlt die Zuteilung dann
   * nicht mehr als verplant. Keine Mail.
   */
  async function boardAntragReiseZuordnen(claimId, signupId) {
    try {
      const { error } = await (await sb()).rpc('board_antrag_reise_zuordnen', { p_claim: claimId, p_signup: signupId });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) { console.error('[LPR] boardAntragReiseZuordnen:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /**
   * VORSTAND (Migration CL): bereits ueberwiesene Vorauszahlung als
   * ausgezahlten Vorgang an einer Reise-Zuteilung erfassen. Zaehlt im Jahr der
   * Auszahlung zum Freibetrag; optional wird die Kontozeile zugeordnet (sie
   * zaehlt dann im Kassenbuch unter "Auszahlungen an Ehrenamtliche", nicht mehr
   * als Kostenart). Keine Zahlungsanweisung, kein Belegversand.
   */
  async function boardVorauszahlungErfassen({ signup_id, betrag, datum, bank_id }) {
    try {
      const { data, error } = await (await sb()).rpc('board_vorauszahlung_erfassen', {
        p_signup: signup_id, p_betrag: Number(betrag), p_datum: datum, p_bank: bank_id || null
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data };
    } catch(e) { console.error('[LPR] boardVorauszahlungErfassen:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function adminCreateTaetigkeitClaim(payload) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const p = payload || {};
    const cents = Math.round(Number(p.amount_cents));
    if (!p.user_id) return { ok: false, error: 'Bitte eine Person auswählen.' };
    if (!Number.isFinite(cents) || cents <= 0) return { ok: false, error: 'Betrag fehlt oder ist ungültig.' };
    if (!String(p.taetigkeit || '').trim()) return { ok: false, error: 'Bitte die Art der Tätigkeit angeben.' };
    if (!String(p.zweck || '').trim()) return { ok: false, error: 'Bitte den Zweck angeben.' };
    if (!p.period_start || !p.period_end) return { ok: false, error: 'Bitte den Zeitraum angeben.' };
    if (p.period_start > p.period_end) return { ok: false, error: 'Der Zeitraum endet vor seinem Beginn.' };
    if (!p.auszahlung_am) return { ok: false, error: 'Bitte das Auszahlungsdatum angeben.' };
    if (p.zahlweg !== 'ueberweisung' && p.zahlweg !== 'bar') return { ok: false, error: 'Bitte den Zahlweg wählen.' };
    const jetzt = new Date().toISOString();
    try {
      const { data, error } = await (await sb()).from('claims').insert({
        user_id: p.user_id,
        source_type: 'taetigkeit',
        kind: 'pauschale',
        pauschale_art: '26a',
        amount: cents / 100,
        amount_breakdown: [],
        period_start: p.period_start,
        period_end: p.period_end,
        status: 'approved',
        submitted_at: jetzt,
        approved_at: jetzt,
        taetigkeit: String(p.taetigkeit).trim(),
        zweck: String(p.zweck).trim(),
        ort: String(p.ort || '').trim() || 'Berlin',
        zahlweg: p.zahlweg,
        auszahlung_am: p.auszahlung_am,
        anderweitig_cents: p.anderweitig_cents == null ? null : Math.max(0, Math.round(Number(p.anderweitig_cents))),
        ueberschreitung_bestaetigt_am: p.ueberschreitung_bestaetigt ? jetzt : null,
        notes: String(p.notes || '').trim() || null
      }).select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, claim: data };
    } catch(e) {
      console.error('[LPR] adminCreateTaetigkeitClaim:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Was der 26a-Beleg ausser dem Antrag braucht: Freibetrag des Jahres und ob
   * die Belegfassung freigegeben ist. Fuer die Vorschau vor der Auszahlung;
   * danach friert claim-mails das Blatt ein.
   */
  async function taetigkeitBelegDaten(claim) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const [werte, fassungen] = await Promise.all([steuerFreibetraege(), belegFreigaben()]);
    if (!werte.ok) return { ok: false, error: werte.error };
    const jahr = claim.freibetrag_jahr || Number(String(claim.auszahlung_am || '').slice(0, 4));
    const fassung = window.LPRBeleg ? LPRBeleg.BELEG_26A_FASSUNG : null;
    return {
      ok: true,
      freibetrag: window.Ehrenamtspauschale ? Ehrenamtspauschale.freibetrag(werte.werte, '26a', jahr) : null,
      fassungFreigegeben: (fassungen.fassungen || []).some(f =>
        f.variante === '26a-taetigkeit' && f.fassung === fassung && f.freigabe_sonja_am)
    };
  }

  async function adminMitgliederFuerAuslage() {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', mitglieder: [] };
    try {
      const { data, error } = await (await sb()).from('profiles')
        .select('id, full_name, role, status')
        .in('role', ['volunteer', 'board']).eq('status', 'approved')
        .order('full_name');
      if (error) return { ok: false, error: error.message, mitglieder: [] };
      return { ok: true, mitglieder: (data || []).map(p => ({ id: p.id, full_name: p.full_name || '—', role: p.role })) };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.', mitglieder: [] }; }
  }

  /**
   * Vereinsauslage anlegen. payload: {user_id, trip_id?, period_start,
   * period_end?, bezeichnung, amount_cents, notes?, files?}.
   *
   * Die Antrags-ID entsteht hier im Browser, und die Belege werden VOR dem
   * Einfügen hochgeladen: der Webhook schickt die Zahlungsanweisung beim
   * INSERT, und die soll schon sagen können, ob Belege vorliegen. Scheitert
   * das Einfügen, werden die Dateien wieder entfernt.
   */
  async function adminCreateVereinsAuslage(payload) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const p = payload || {};
    if (!p.user_id) return { ok: false, error: 'Bitte eine Person auswählen.' };
    const bez = String(p.bezeichnung || '').trim();
    if (!bez) return { ok: false, error: 'Bitte eine Bezeichnung angeben.' };
    const cents = Math.round(Number(p.amount_cents));
    if (!Number.isFinite(cents) || cents <= 0) return { ok: false, error: 'Betrag fehlt oder ist ungültig.' };
    const von = p.period_start || null;
    const bis = p.period_end || von;
    if (!von) return { ok: false, error: 'Bitte das Datum der Ausgabe angeben.' };
    if (bis < von) return { ok: false, error: 'Das Enddatum liegt vor dem Anfangsdatum.' };
    const files = Array.from(p.files || []);
    for (const f of files) { const r = pruefeBelegDatei(f); if (!r.ok) return { ok: false, error: r.error }; }

    const id = crypto.randomUUID();
    let pfade = [];
    try {
      const client = await sb();
      if (files.length) {
        const up = await uploadAuslageBelege(id, files);
        pfade = up.pfade || [];
        if (!up.ok) {
          if (pfade.length) await client.storage.from(AUSLAGEN_BUCKET).remove(pfade);
          return { ok: false, error: up.error };
        }
      }
      const jetzt = new Date().toISOString();
      const { data: claim, error } = await client.from('claims').insert({
        id,
        user_id: p.user_id,
        kind: 'auslage',
        auslage_art: 'beleg',
        source_type: 'verein',
        trip_id: p.trip_id || null,
        amount: cents / 100,
        amount_breakdown: [{ label: bez, amount: cents / 100 }],
        period_start: von,
        period_end: bis,
        status: 'approved',
        submitted_at: jetzt,
        approved_at: jetzt,
        pauschale_art: null,
        notes: (p.notes || '').trim() || null
      }).select().single();
      if (error) {
        if (pfade.length) await client.storage.from(AUSLAGEN_BUCKET).remove(pfade);
        return { ok: false, error: 'Auslage konnte nicht gespeichert werden: ' + error.message };
      }
      return { ok: true, claim, belege: pfade.length };
    } catch(e) {
      console.error('[LPR] adminCreateVereinsAuslage:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Vereinsauslage durch das Mitglied selbst (Stufe 2). Ablauf:
   *   1. Entwurf anlegen (status 'draft' — dazu schweigt claim-mails),
   *   2. Belege in den Ordner des Entwurfs hochladen,
   *   3. RPC auslage_einreichen: prüft eigenen Entwurf und mindestens einen
   *      Beleg und setzt 'submitted' — erst das löst die Eingangsmeldung aus.
   * Ein Schutz-Trigger lässt Mitglieder Vereinsauslagen nur als Entwurf
   * anlegen; der Umweg über den Entwurf ist also Pflicht, nicht Stil.
   * Scheitert Schritt 2 oder 3, bleibt der Entwurf stehen und lässt sich über
   * meinenAuslageEntwurfEinreichen() fortsetzen (draftId in der Antwort).
   */
  async function meineAuslageEinreichen(payload) {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht eingeloggt.' };
    const p = payload || {};
    const bez = String(p.bezeichnung || '').trim();
    if (bez.length < 3) return { ok: false, error: 'Bitte beschreibe kurz, wofür du Geld ausgelegt hast.' };
    const cents = Math.round(Number(p.amount_cents));
    if (!Number.isFinite(cents) || cents <= 0) return { ok: false, error: 'Betrag fehlt oder ist ungültig.' };
    const von = p.period_start || null;
    const bis = p.period_end || von;
    if (!von) return { ok: false, error: 'Bitte das Datum der Ausgabe angeben.' };
    if (bis < von) return { ok: false, error: 'Das Enddatum liegt vor dem Anfangsdatum.' };
    const files = Array.from(p.files || []);
    if (!files.length) return { ok: false, error: 'Bitte mindestens einen Beleg (PDF oder Foto) anhängen.' };
    for (const f of files) { const r = pruefeBelegDatei(f); if (!r.ok) return { ok: false, error: r.error }; }
    const prof = await getMyProfile();
    if (!prof.ok) return { ok: false, error: 'Profil konnte nicht geladen werden.' };
    if (!prof.profile.iban) return { ok: false, error: 'Bitte erst deine IBAN im Profil hinterlegen.' };

    const id = crypto.randomUUID();
    try {
      const client = await sb();
      const { error } = await client.from('claims').insert({
        id,
        user_id: s.id,
        kind: 'auslage',
        auslage_art: 'beleg',
        source_type: 'verein',
        trip_id: p.trip_id || null,
        amount: cents / 100,
        amount_breakdown: [{ label: bez, amount: cents / 100 }],
        period_start: von,
        period_end: bis,
        status: 'draft',
        pauschale_art: null,
        notes: (p.notes || '').trim() || null
      });
      if (error) return { ok: false, error: 'Antrag konnte nicht angelegt werden: ' + error.message };
      return await meinenAuslageEntwurfEinreichen(id, files);
    } catch(e) {
      console.error('[LPR] meineAuslageEinreichen:', e);
      return { ok: false, error: 'Netzwerkfehler.', draftId: id };
    }
  }

  /** Belege an einen eigenen Entwurf hängen (optional) und ihn einreichen. */
  async function meinenAuslageEntwurfEinreichen(claimId, files) {
    const liste = Array.from(files || []);
    try {
      if (liste.length) {
        const up = await _belegeHochladen(claimId, liste);
        if (!up.ok) return { ok: false, error: up.error + ' Dein Entwurf ist gespeichert — du kannst ihn unter „Meine Anträge" fortsetzen.', draftId: claimId };
      }
      const { data, error } = await (await sb()).rpc('auslage_einreichen', { p_claim: claimId });
      if (error) return { ok: false, error: error.message, draftId: claimId };
      return { ok: true, claimId, hinweis: data };
    } catch(e) {
      console.error('[LPR] meinenAuslageEntwurfEinreichen:', e);
      return { ok: false, error: 'Netzwerkfehler.', draftId: claimId };
    }
  }

  async function adminSetSitzRate(shift, amount, effectiveFrom, beschluss) {
    try {
      const client = await sb();
      const { data, error } = await client.rpc('admin_set_sitz_rate', {
        p_shift: shift, p_amount: amount,
        p_effective_from: effectiveFrom, p_beschluss: (beschluss || null)
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, rate: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] adminSetSitzRate:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Fördermittel-Cockpit ────────────────────────────────────────────────
  // Alle drei Tabellen sind board-only per RLS. Ein Nicht-Board bekommt keine
  // Fehlermeldung, sondern eine leere Liste — die Seite prüft deshalb zusätzlich
  // die Rolle, damit der Unterschied zwischen "leer" und "kein Zugriff" sichtbar ist.
  // Rückgabe: null = Fehler, [] = nichts vorhanden.

  // ---- Playbook ----------------------------------------------------------
  // Das Betriebshandbuch des Vereins. Der Inhalt liegt in der Datenbank und
  // NICHT im Repo: dieses Repo ist oeffentlich und GitHub Pages liefert jede
  // Datei darin aus. Lesen darf nur der Vorstand (Policy ueber is_board()).
  // Rueckgabe: null = Fehler, [] = nichts eingespielt.
  async function playbookKapitel() {
    try {
      const { data, error } = await (await sb())
        .from('playbook_kapitel')
        .select('slug,nummer,titel,lede,gruppe,inhalt_md,stand')
        .order('sortierung', { ascending: true });
      if (error) { console.error('[LPR] playbookKapitel:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] playbookKapitel failed:', e); return null; }
  }

  // ---- Vorstandsseiten (Marketing-Hub u. a.) -----------------------------
  // Wie das Playbook: Inhalt in der Datenbank, nicht im oeffentlichen Repo.
  // Lesen nur der Vorstand (Policy ueber is_board()).
  // Rueckgabe: null = Fehler, [] = nichts eingespielt.
  async function adminSeiten() {
    try {
      const { data, error } = await (await sb())
        .from('admin_seiten')
        .select('slug,titel,html,stand')
        .order('slug', { ascending: true });
      if (error) { console.error('[LPR] adminSeiten:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] adminSeiten failed:', e); return null; }
  }

  // Freigabe-Status der Social-Media-Beitraege (Marketing-Hub). Nur Vorstand (RLS).
  async function marketingStatusListe() {
    try {
      const { data, error } = await (await sb())
        .from('marketing_beitrag_status')
        .select('schluessel,status,notiz,geaendert_am');
      if (error) { console.error('[LPR] marketingStatusListe:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] marketingStatusListe failed:', e); return null; }
  }

  async function marketingStatusSetzen(schluessel, status, notiz) {
    try {
      const { error } = await (await sb())
        .from('marketing_beitrag_status')
        .upsert({ schluessel, status, notiz: notiz || null }, { onConflict: 'schluessel' });
      if (error) { console.error('[LPR] marketingStatusSetzen:', error); return false; }
      return true;
    } catch(e) { console.error('[LPR] marketingStatusSetzen failed:', e); return false; }
  }

  async function foerderListProgramme() {
    try {
      const { data, error } = await (await sb())
        .from('foerder_programme')
        .select('*')
        .order('sortierung', { ascending: true })
        .order('programm', { ascending: true });
      if (error) { console.error('[LPR] foerderListProgramme:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderListProgramme failed:', e); return null; }
  }

  async function foerderListAufgaben() {
    try {
      const { data, error } = await (await sb())
        .from('foerder_aufgaben')
        .select('*')
        .order('faellig_am', { ascending: true, nullsFirst: false })
        .order('sortierung', { ascending: true });
      if (error) { console.error('[LPR] foerderListAufgaben:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderListAufgaben failed:', e); return null; }
  }

  async function foerderListNotizen(programmId) {
    try {
      const { data, error } = await (await sb())
        .from('foerder_notizen')
        .select('*')
        .eq('programm_id', programmId)
        .order('created_at', { ascending: false });
      if (error) { console.error('[LPR] foerderListNotizen:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderListNotizen failed:', e); return null; }
  }

  // created_by setzt die Datenbank per default auth.uid() — der Client schickt es
  // bewusst nicht mit, sonst koennte er bestimmen, wer etwas angelegt hat.
  async function foerderCreateAufgabe(felder) {
    try {
      const { data, error } = await (await sb())
        .from('foerder_aufgaben')
        .insert({
          programm_id: felder.programm_id || null,
          titel: felder.titel,
          beschreibung: felder.beschreibung || null,
          status: felder.status || 'offen',
          faellig_am: felder.faellig_am || null,
          zustaendig: felder.zustaendig || null
        })
        .select()
        .single();
      if (error) { console.error('[LPR] foerderCreateAufgabe:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] foerderCreateAufgabe failed:', e); return null; }
  }

  // Nur die Felder, die im Portal geändert werden dürfen. repo_key, programm_id
  // und die Zeitstempel sind bewusst nicht dabei — sie gehören dem Sync bzw. dem Trigger.
  async function foerderUpdateAufgabe(id, felder) {
    const erlaubt = {};
    for (const k of ['titel','beschreibung','status','faellig_am','zustaendig']) {
      if (k in felder) erlaubt[k] = felder[k];
    }
    try {
      const { data, error } = await (await sb())
        .from('foerder_aufgaben').update(erlaubt).eq('id', id).select().single();
      if (error) { console.error('[LPR] foerderUpdateAufgabe:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] foerderUpdateAufgabe failed:', e); return null; }
  }

  async function foerderCreateNotiz(programmId, text) {
    try {
      const { data, error } = await (await sb())
        .from('foerder_notizen')
        .insert({ programm_id: programmId, text })
        .select().single();
      if (error) { console.error('[LPR] foerderCreateNotiz:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] foerderCreateNotiz failed:', e); return null; }
  }

  // Für die Anzeige von "erledigt von" — Board darf profiles lesen (wie admin-mitwirkende).
  // Mit ids wird nur nach den tatsächlich gebrauchten Namen gefragt, statt die
  // ganze Mitgliederliste zu holen; ohne ids bleibt das alte Verhalten.
  async function foerderNamen(ids) {
    try {
      if (Array.isArray(ids)) {
        const gesucht = [...new Set(ids.filter(Boolean))];
        if (!gesucht.length) return {};
        const { data, error } = await (await sb())
          .from('profiles').select('id, full_name').in('id', gesucht);
        if (error) { console.error('[LPR] foerderNamen:', error); return {}; }
        return Object.fromEntries((data || []).map(p => [p.id, p.full_name || '—']));
      }
      const { data, error } = await (await sb()).from('profiles').select('id, full_name');
      if (error) { console.error('[LPR] foerderNamen:', error); return {}; }
      return Object.fromEntries((data || []).map(p => [p.id, p.full_name || '—']));
    } catch(e) { console.error('[LPR] foerderNamen failed:', e); return {}; }
  }

  // ── Fördermittel-Bereich: Arbeitsplan, Nachweismappe, Anträge ──────────
  // Alles board-only per RLS. Rückgabe wie bei foerder*: null = Fehler,
  // [] = nichts vorhanden. Etappe 1 ist lesend.

  // Arbeitsplan = Cockpit-Aufgaben mit gesetzter Phase, gleich welcher Vorgang.
  async function foerderArbeitsplan() {
    try {
      const { data, error } = await (await sb())
        .from('aufgaben')
        .select('*, vorgang:vorgaenge(id, titel, status)')
        .not('arbeitsplan_phase', 'is', null)
        .order('arbeitsplan_phase', { ascending: true })
        .order('sortierung', { ascending: true });
      if (error) { console.error('[LPR] foerderArbeitsplan:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderArbeitsplan failed:', e); return null; }
  }

  async function foerderDokumentKategorien() {
    try {
      const { data, error } = await (await sb())
        .from('document_categories')
        .select('*')
        .order('sortierung', { ascending: true });
      if (error) { console.error('[LPR] foerderDokumentKategorien:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderDokumentKategorien failed:', e); return null; }
  }

  async function foerderDokumente() {
    try {
      const { data, error } = await (await sb())
        .from('association_documents')
        .select('*')
        .order('category', { ascending: true })
        .order('version', { ascending: false });
      if (error) { console.error('[LPR] foerderDokumente:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderDokumente failed:', e); return null; }
  }

  async function foerderAntraege() {
    try {
      const { data, error } = await (await sb())
        .from('funding_applications')
        .select('*, projekt:funding_projects(*), positionen:funding_application_items(*), ' +
                'anlagen:funding_application_documents(document_id, sort_order)')
        .order('created_at', { ascending: false });
      if (error) { console.error('[LPR] foerderAntraege:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderAntraege failed:', e); return null; }
  }

  // ── Fördermittel Etappe 2: Nachweismappe schreiben ─────────────────────
  // Dateien liegen im PRIVATEN Bucket vereinsdokumente (Policies nur Vorstand).
  // Abruf nur ueber kurzlebige signierte Adressen, nie ueber eine oeffentliche.

  const DOK_BUCKET = 'vereinsdokumente';

  function _dateiname(name) {
    return String(name || 'datei')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/ß/g, 'ss').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-')
      .slice(-80) || 'datei';
  }

  /**
   * Legt ein Dokument an — oder eine neue Version, wenn `ersetzt` die id der
   * bisherigen ist. Die alte Zeile bleibt stehen und zeigt per replaced_by auf
   * die neue. Eine Datei wird nie ueberschrieben.
   */
  async function foerderDokumentSpeichern({ datei, category, title, document_date, valid_until, drive_url, note, ersetzt, maxMb } = {}) {
    // maxMb: Versammlungsunterlagen duerfen bis 50 MB (Bucket-Limit seit CQ2),
    // die Nachweismappe bleibt bei ihren 20 MB.
    const grenzeMb = maxMb || 20;
    if (!category || !String(title || '').trim()) return { ok: false, error: 'Kategorie und Titel sind Pflicht.' };
    if (!datei && !String(drive_url || '').trim()) return { ok: false, error: 'Bitte eine Datei wählen oder einen Drive-Link angeben.' };
    if (datei && datei.size > grenzeMb * 1024 * 1024) return { ok: false, error: 'Die Datei ist größer als ' + grenzeMb + ' MB.' };
    try {
      const client = await sb();
      let version = 1, alt = null;
      if (ersetzt) {
        const r = await client.from('association_documents').select('id, version, replaced_by').eq('id', ersetzt).single();
        if (r.error || !r.data) return { ok: false, error: 'Die bisherige Fassung wurde nicht gefunden.' };
        if (r.data.replaced_by) return { ok: false, error: 'Diese Fassung wurde schon ersetzt.' };
        alt = r.data; version = alt.version + 1;
      }
      let pfad = null;
      if (datei) {
        pfad = category + '/' + crypto.randomUUID() + '-' + _dateiname(datei.name);
        const up = await client.storage.from(DOK_BUCKET).upload(pfad, datei, { upsert: false, contentType: datei.type || undefined });
        if (up.error) return { ok: false, error: 'Hochladen fehlgeschlagen: ' + up.error.message };
      }
      const { data, error } = await client.from('association_documents').insert({
        category,
        title: String(title).trim(),
        document_date: document_date || null,
        valid_until: valid_until || null,
        storage_path: pfad,
        drive_url: String(drive_url || '').trim() || null,
        note: String(note || '').trim() || null,
        version
      }).select().single();
      if (error) {
        // Die Datei ohne Zeile waere ein Waisenkind im Speicher.
        if (pfad) await client.storage.from(DOK_BUCKET).remove([pfad]);
        return { ok: false, error: error.message };
      }
      if (alt) {
        const u = await client.from('association_documents').update({ replaced_by: data.id }).eq('id', alt.id).select('id');
        if (u.error || !u.data || !u.data.length) {
          return { ok: true, dokument: data, warnung: 'Neue Fassung gespeichert, aber die alte ist nicht als ersetzt markiert.' };
        }
      }
      return { ok: true, dokument: data };
    } catch(e) {
      console.error('[LPR] foerderDokumentSpeichern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function foerderDokumentOeffnen(pfad) {
    try {
      const { data, error } = await (await sb()).storage.from(DOK_BUCKET).createSignedUrl(pfad, 120);
      if (error || !data) return { ok: false, error: error ? error.message : 'Keine Adresse erhalten.' };
      return { ok: true, url: data.signedUrl };
    } catch(e) {
      console.error('[LPR] foerderDokumentOeffnen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Fördermittel Etappe 2: Anträge schreiben ───────────────────────────
  // Freigabe, Vier-Augen-Regel und das Zuruecksetzen bei Betragsaenderung
  // stehen in der Datenbank (Migration AO). Hier wird nur zugestellt.

  const PROJEKT_FELDER = ['title','purpose','short_description','target_group','duration_text',
                          'location','description_md','status'];
  const ANTRAG_FELDER  = ['programm_id','project_id','program_line','external_reference','status',
                          'amount_requested','show_bank_details','submitted_at','submitted_via',
                          'submit_note','decision_at','decision_note','vorgang_id',
                          'recipient_address','cover_letter'];

  async function foerderProjekte() {
    try {
      const { data, error } = await (await sb()).from('funding_projects').select('*').order('title');
      if (error) { console.error('[LPR] foerderProjekte:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] foerderProjekte failed:', e); return null; }
  }

  async function foerderProjektSpeichern(id, felder) {
    try {
      const satz = _nurErlaubt(felder || {}, PROJEKT_FELDER);
      const q = (await sb()).from('funding_projects');
      const { data, error } = id
        ? await q.update(satz).eq('id', id).select().single()
        : await q.insert(satz).select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, projekt: data };
    } catch(e) {
      console.error('[LPR] foerderProjektSpeichern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function foerderAntrag(id) {
    try {
      const { data, error } = await (await sb())
        .from('funding_applications')
        .select('*, projekt:funding_projects(*), positionen:funding_application_items(*), ' +
                'anlagen:funding_application_documents(document_id, sort_order)')
        .eq('id', id).single();
      if (error) { console.error('[LPR] foerderAntrag:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] foerderAntrag failed:', e); return null; }
  }

  async function foerderAntragSpeichern(id, felder) {
    try {
      const satz = _nurErlaubt(felder || {}, ANTRAG_FELDER);
      const q = (await sb()).from('funding_applications');
      const { data, error } = id
        ? await q.update(satz).eq('id', id).select().single()
        : await q.insert(satz).select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, antrag: data };
    } catch(e) {
      console.error('[LPR] foerderAntragSpeichern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** an = true setzt die Freigabe (Person und Zeit vergibt die Datenbank), false nimmt sie zurueck. */
  async function foerderAntragFreigabe(id, art, an) {
    const spalte = art === 'finanzen' ? 'freigabe_finanzen_am' : art === 'vorstand' ? 'freigabe_vorstand_am' : null;
    if (!spalte) return { ok: false, error: 'Unbekannte Freigabe.' };
    try {
      const { data, error } = await (await sb())
        .from('funding_applications').update({ [spalte]: an ? new Date().toISOString() : null })
        .eq('id', id).select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, antrag: data };
    } catch(e) {
      console.error('[LPR] foerderAntragFreigabe:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Loescht einen Antrag im Entwurf samt Plan und Anlagen-Verweisen (cascade).
   * Das Vorhaben geht mit, wenn kein anderer Antrag daran haengt; der Vorgang im
   * Cockpit wird verworfen statt geloescht, sein Verlauf bleibt lesbar.
   * Versandfertige und verschickte Antraege weist die Datenbank ab.
   */
  async function foerderAntragLoeschen(id) {
    try {
      const client = await sb();
      const { data: a, error: lErr } = await client
        .from('funding_applications').select('id, project_id, vorgang_id, status').eq('id', id).single();
      if (lErr || !a) return { ok: false, error: 'Der Antrag wurde nicht gefunden.' };
      const { data, error } = await client.from('funding_applications').delete().eq('id', id).select('id');
      if (error) return { ok: false, error: error.message };
      // RLS loescht still nichts, statt einen Fehler zu werfen — deshalb zaehlen.
      if (!data || !data.length) return { ok: false, error: 'Der Antrag wurde nicht gelöscht.' };

      const { count } = await client.from('funding_applications')
        .select('id', { count: 'exact', head: true }).eq('project_id', a.project_id);
      if (count === 0) await client.from('funding_projects').delete().eq('id', a.project_id);
      if (a.vorgang_id) await client.from('vorgaenge').update({ status: 'verworfen' }).eq('id', a.vorgang_id);
      return { ok: true };
    } catch(e) {
      console.error('[LPR] foerderAntragLoeschen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Ersetzt den Kosten- und Finanzierungsplan. Nur aufrufen, wenn sich etwas
   * geaendert hat: Jede Aenderung nimmt eine erteilte Freigabe Finanzen zurueck.
   */
  async function foerderPositionenErsetzen(applicationId, positionen) {
    try {
      const client = await sb();
      const del = await client.from('funding_application_items').delete().eq('application_id', applicationId);
      if (del.error) return { ok: false, error: del.error.message };
      if (!positionen.length) return { ok: true };
      const { error } = await client.from('funding_application_items').insert(positionen.map((p, i) => ({
        application_id: applicationId,
        kind: p.kind,
        financing_type: p.kind === 'financing' ? p.financing_type : null,
        label: String(p.label || '').trim(),
        amount: Number(p.amount) || 0,
        note: String(p.note || '').trim() || null,
        sortierung: (i + 1) * 10
      })));
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] foerderPositionenErsetzen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function foerderAnlagenErsetzen(applicationId, dokumentIds) {
    try {
      const client = await sb();
      const del = await client.from('funding_application_documents').delete().eq('application_id', applicationId);
      if (del.error) return { ok: false, error: del.error.message };
      if (!dokumentIds.length) return { ok: true };
      const { error } = await client.from('funding_application_documents').insert(
        dokumentIds.map((d, i) => ({ application_id: applicationId, document_id: d, sort_order: (i + 1) * 10 })));
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] foerderAnlagenErsetzen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Cockpit: Assistenz der Geschäftsführung ─────────────────────────────
  // Alle vier Zugänge sind board-only per RLS. Ein Nicht-Board bekommt keine
  // Fehlermeldung, sondern eine leere Liste — die Seite prüft deshalb zusätzlich
  // die Rolle, damit der Unterschied zwischen "leer" und "kein Zugriff" sichtbar
  // bleibt. Rückgabe: null = Fehler, [] = nichts vorhanden. Wie bei foerder*.
  //
  // Etappe A ist LESEND. Anlegen, Erledigen und Nachfassen kommen in Etappe B;
  // bis dahin bearbeitet man einen abgeleiteten Punkt dort, wo er herkommt.

  // Die abgeleiteten Punkte — Rechnungen, Überweisungen, Fristen, ablaufende
  // Dokumente. Kommen aus einer Sicht und nicht aus einer Tabelle: das Cockpit
  // hält keine Kopien, sonst gäbe es zwei Wahrheiten über dieselbe Rechnung.
  async function cockpitPunkte() {
    try {
      // Ueber die Funktion und nicht ueber die Sicht: v_cockpit_punkte ist
      // fuer niemanden freigegeben. cockpit_punkte() ist security definer mit
      // is_board()-Gate — ein Nicht-Vorstand bekommt hier einen Fehler und
      // keine leere Liste, und das ist Absicht.
      const { data, error } = await (await sb()).rpc('cockpit_punkte');
      if (error) { console.error('[LPR] cockpitPunkte:', error); return null; }
      return (data || []).slice().sort((a, b) => {
        const da = a.faellig_am || '9999-12-31', db = b.faellig_am || '9999-12-31';
        if (da !== db) return da < db ? -1 : 1;
        return (a.prio || 2) - (b.prio || 2);
      });
    } catch(e) { console.error('[LPR] cockpitPunkte failed:', e); return null; }
  }

  async function cockpitListVorgaenge(nurAktive) {
    try {
      let q = (await sb())
        .from('vorgaenge')
        .select('*')
        .order('prio', { ascending: true })
        .order('sortierung', { ascending: true })
        .order('titel', { ascending: true });
      // Abgeschlossene und verworfene Vorgänge sind Archiv. Sie gehören nicht
      // auf eine Seite, die sagt, was jetzt dran ist.
      if (nurAktive !== false) q = q.in('status', ['aktiv', 'wartet']);
      const { data, error } = await q;
      if (error) { console.error('[LPR] cockpitListVorgaenge:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] cockpitListVorgaenge failed:', e); return null; }
  }

  // Ohne vorgangId: alle offenen und wartenden Aufgaben — das ist die Liste
  // "Jetzt dran". Mit vorgangId: die Aufgabenliste eines Vorgangs, dann auch
  // die erledigten, denn dort ist der Fortschritt die Aussage.
  async function cockpitListAufgaben(vorgangId) {
    try {
      let q = (await sb()).from('aufgaben').select('*');
      if (vorgangId) {
        q = q.eq('vorgang_id', vorgangId)
             .order('sortierung', { ascending: true })
             .order('created_at', { ascending: true });
      } else {
        q = q.in('status', ['offen', 'wartet'])
             .order('faellig_am', { ascending: true, nullsFirst: false })
             .order('sortierung', { ascending: true });
      }
      const { data, error } = await q;
      if (error) { console.error('[LPR] cockpitListAufgaben:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] cockpitListAufgaben failed:', e); return null; }
  }

  async function cockpitVerlauf(vorgangId) {
    try {
      const { data, error } = await (await sb())
        .from('vorgang_verlauf')
        .select('*')
        .eq('vorgang_id', vorgangId)
        .order('created_at', { ascending: false });
      if (error) { console.error('[LPR] cockpitVerlauf:', error); return null; }
      return data || [];
    } catch(e) { console.error('[LPR] cockpitVerlauf failed:', e); return null; }
  }

  // Kennzahlen für die Leiste oben. Ohne Zeitraum: die laufende Woche, Montag
  // bis Sonntag — derselbe Zuschnitt, den die Wochenmail benutzt.
  async function cockpitKennzahlen(von, bis) {
    try {
      const { data, error } = await (await sb()).rpc('cockpit_kennzahlen', {
        p_von: von || null, p_bis: bis || null
      });
      if (error) { console.error('[LPR] cockpitKennzahlen:', error); return null; }
      return _rpcRow(data);
    } catch(e) { console.error('[LPR] cockpitKennzahlen failed:', e); return null; }
  }

  // ── Cockpit: schreiben (Etappe B) ───────────────────────────────────────
  // Jede Funktion hat eine Positivliste der Felder, die der Client setzen darf.
  // created_by, erledigt_am, erledigt_von und seed_key stehen bewusst nicht
  // darin: die gehoeren der Datenbank bzw. dem Seed. Muster: foerderUpdateAufgabe.

  const VORGANG_FELDER = ['titel','bereich','status','beschreibung','zustaendig',
                          'ansprechpartner','kontakt','aktenzeichen','link','prio',
                          'sortierung','abgeschlossen_am'];
  // status fehlt hier mit Absicht — Statuswechsel laufen ueber
  // cockpitSetAufgabeStatus(), damit die Regeln an EINER Stelle stehen.
  const AUFGABE_FELDER = ['vorgang_id','titel','beschreibung','art','faellig_am',
                          'faellig_hart','zustaendig','wartet_auf','abhaengig_von',
                          'erinnern','sortierung','arbeitsplan_phase'];

  function _nurErlaubt(felder, liste) {
    const raus = {};
    for (const k of liste) if (k in felder) raus[k] = felder[k] === '' ? null : felder[k];
    return raus;
  }

  async function cockpitCreateVorgang(felder) {
    try {
      const satz = _nurErlaubt(felder || {}, VORGANG_FELDER);
      if (!satz.titel || !String(satz.titel).trim()) return null;
      const { data, error } = await (await sb())
        .from('vorgaenge').insert(satz).select().single();
      if (error) { console.error('[LPR] cockpitCreateVorgang:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] cockpitCreateVorgang failed:', e); return null; }
  }

  async function cockpitUpdateVorgang(id, felder) {
    try {
      const satz = _nurErlaubt(felder || {}, VORGANG_FELDER);
      if (!Object.keys(satz).length) return null;
      const { data, error } = await (await sb())
        .from('vorgaenge').update(satz).eq('id', id).select().single();
      if (error) { console.error('[LPR] cockpitUpdateVorgang:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] cockpitUpdateVorgang failed:', e); return null; }
  }

  async function cockpitCreateAufgabe(felder) {
    try {
      const satz = _nurErlaubt(felder || {}, AUFGABE_FELDER);
      if (!satz.titel || !String(satz.titel).trim()) return null;
      // status darf beim Anlegen mit, aber nur aus der erlaubten Liste — eine
      // Aufgabe, die gleich wartet, ist ein normaler Fall.
      if (felder.status && ['offen','wartet'].includes(felder.status)) satz.status = felder.status;
      const { data, error } = await (await sb())
        .from('aufgaben').insert(satz).select().single();
      if (error) { console.error('[LPR] cockpitCreateAufgabe:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] cockpitCreateAufgabe failed:', e); return null; }
  }

  async function cockpitUpdateAufgabe(id, felder) {
    try {
      const satz = _nurErlaubt(felder || {}, AUFGABE_FELDER);
      if (!Object.keys(satz).length) return null;
      const { data, error } = await (await sb())
        .from('aufgaben').update(satz).eq('id', id).select().single();
      if (error) { console.error('[LPR] cockpitUpdateAufgabe:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] cockpitUpdateAufgabe failed:', e); return null; }
  }

  /**
   * Ein Weg fuer alle Statuswechsel.
   *
   * Die Zeitstempel und die Verlaufszeile schreibt die Datenbank (Trigger aus
   * Etappe A). Hier steht nur, was der Browser mitschicken darf — und die eine
   * Regel, die der Client kennen muss: "wartet" ohne Grund weist die Datenbank
   * ab, das soll als Fehlermeldung und nicht als Rueckfrage ankommen.
   */
  async function cockpitSetAufgabeStatus(id, status, wartetAuf) {
    if (!['offen','wartet','erledigt','verworfen'].includes(status)) {
      return { ok: false, error: 'Unbekannter Status.' };
    }
    const satz = { status };
    if (status === 'wartet') {
      const grund = String(wartetAuf || '').trim();
      if (!grund) return { ok: false, error: 'Worauf wird gewartet? Ohne Angabe geht es nicht.' };
      satz.wartet_auf = grund;
    }
    try {
      const { data, error } = await (await sb())
        .from('aufgaben').update(satz).eq('id', id).select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, aufgabe: data };
    } catch(e) {
      console.error('[LPR] cockpitSetAufgabeStatus:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Ueber die RPC und nicht in zwei Schritten: Datum und Spur gehoeren
  // zusammen. Faellt der zweite Schritt aus, stuende dort ein Datum, das
  // niemand mehr erklaeren kann.
  async function cockpitNachgefasst(id, text) {
    try {
      const { data, error } = await (await sb())
        .rpc('aufgabe_nachgefasst', { p_id: id, p_text: (text || '').trim() || null });
      if (error) return { ok: false, error: error.message };
      return { ok: true, aufgabe: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] cockpitNachgefasst:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function cockpitCreateNotiz(vorgangId, text, aufgabeId) {
    const inhalt = String(text || '').trim();
    if (!inhalt) return null;
    try {
      const { data, error } = await (await sb())
        .from('vorgang_verlauf')
        .insert({ vorgang_id: vorgangId, aufgabe_id: aufgabeId || null,
                  art: 'notiz', text: inhalt })
        .select().single();
      if (error) { console.error('[LPR] cockpitCreateNotiz:', error); return null; }
      return data;
    } catch(e) { console.error('[LPR] cockpitCreateNotiz failed:', e); return null; }
  }

  // Wer kann zustaendig sein: die Vorstandskonten. Seit dem 13.09.2026 sind das
  // drei — das Sammelpostfach und die persoenlichen Konten von Eric und Sonja.
  async function cockpitZustaendige() {
    try {
      const { data, error } = await (await sb())
        .from('profiles').select('id, full_name, email')
        .eq('role', 'board').order('full_name');
      if (error) { console.error('[LPR] cockpitZustaendige:', error); return []; }
      return data || [];
    } catch(e) { console.error('[LPR] cockpitZustaendige failed:', e); return []; }
  }

  // ── Block D: Rechnungsstellung ─────────────────────────────────────────
  // Wahrheitsquelle fuer Nummern und Summen ist die Datenbank (issue_invoice).
  // Im Browser wird nur zur Anzeige gerechnet.

  const VEREIN = {
    name:         'Leben Pflegen Reisen e.V.',
    strasse:      'Stephanstr. 46',
    ort:          '10559 Berlin',
    register:     'Amtsgericht Charlottenburg, VR 42682 B',
    // Zugeteilt am 20.07.2026 vom Finanzamt fuer Koerperschaften I Berlin.
    // § 14 UStG verlangt Steuernummer oder USt-IdNr.; letztere hat der Verein
    // nicht, deshalb steht diese Nummer auf jeder Rechnung.
    steuernummer: '27/671/51395',
    ustidnr:      'nicht erteilt',
    iban:         'DE14 1005 0000 0191 6497 83',
    bic:          'BELADEBEXXX',
    bank:         'Berliner Sparkasse',
    email:        'info@lebenpflegenreisen.de',
    // Seit 01.08.2026 sitewide; steht u. a. in der Widerrufsbelehrung (Pflichtangabe).
    telefon:      '0174 3409116',
    web:          'lebenpflegenreisen.de',
    vorstand:     'Eric Borchert · Sonja Vogl',
    claim:        'Menschen begleiten. Würde bewahren. Teilhabe ermöglichen.'
  };

  const BILLING_DEFAULT_SHIFT_CENTS = 20000;   // 200 € je Sitzwachen-Schicht

  function centsToEUR(c) { return formatEUR((Number(c) || 0) / 100); }

  // Nimmt deutsche Eingaben ('1.234,56', '200', '19,5') und liefert Cent.
  //
  // Ein Punkt ist hier normalerweise der Tausendertrenner. ABER: Ein Punkt ohne
  // Komma, der auf genau zwei Ziffern endet, ist in der Praxis ein
  // Dezimalpunkt -- so kommen Betraege aus Mails, Tabellen und englischen
  // Oberflaechen. Ohne diese Ausnahme wurde aus '19.90' der Betrag 1.990 EUR,
  // und zwar still: auf einer Rechnung an eine Klinik das Hundertfache.
  // '1.234' bleibt dagegen 1.234 EUR (drei Ziffern), '1.234,56' ebenfalls,
  // weil dort ein Komma steht.
  function eurToCents(v) {
    if (typeof v === 'number') return Math.round(v * 100);
    let roh = String(v ?? '').trim();
    if (!roh.includes(',') && /\.\d{2}$/.test(roh) && (roh.match(/\./g) || []).length === 1) {
      roh = roh.replace('.', ',');
    }
    const s = roh.replace(/\./g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
    if (!s) return 0;
    return Math.round((parseFloat(s) || 0) * 100);
  }

  // Menge ist numeric(10,2) und wird deutsch getippt: '1,5' muss 1.5 werden.
  // Number('1,5') ist NaN und landete als stille 0 auf der Rechnung.
  function qtyToNumber(v) { return typeof v === 'number' ? v : eurToCents(v) / 100; }

  // Wandelt die Euro-Eingabe des Vergleichspreises (trips.anreise_vergleich_cents)
  // in Cent um. Anders als eurToCents() selbst, die bei leerer oder kaputter
  // Eingabe still 0 liefert, MUSS dieses Feld "leer" strikt von "0 Euro"
  // unterscheiden: leer heißt "für diese Reise ist keine Auto-Anreisepauschale
  // hinterlegt", während 0 Euro fälschlich eine Erstattung von 0 EUR
  // rechtfertigen würde. Ungültige Eingaben werden abgewiesen statt still zu
  // 0 zu werden.
  // Rückgabe: { ok:true, cents:number|null } oder { ok:false, error:string }
  function parseVergleichspreisCents(v) {
    const s = String(v ?? '').trim();
    if (!s) return { ok: true, cents: null };
    // eurToCents() behandelt '.' immer als Tausendertrenner (deutsches Format).
    // Für dieses Feld sollen aber auch einfache Eingaben mit Punkt als
    // Dezimaltrenner funktionieren (z. B. aus Copy-Paste), deshalb hier erst
    // prüfen/normalisieren, bevor eurToCents() genutzt wird.
    if (!/^\d{1,6}([.,]\d{1,2})?$/.test(s)) {
      return { ok: false, error: 'Vergleichspreis ungültig. Bitte z. B. "25" oder "25,00" eingeben.' };
    }
    const cents = eurToCents(s.replace('.', ','));
    if (!Number.isFinite(cents) || cents <= 0) {
      return { ok: false, error: 'Vergleichspreis ungültig.' };
    }
    return { ok: true, cents };
  }

  function itemAmountCents(quantity, unitPriceCents) {
    return Math.round((qtyToNumber(quantity) || 0) * (Number(unitPriceCents) || 0));
  }

  function invoiceSubtotalCents(items) {
    return (items || []).reduce((sum, i) => sum + (Number(i.amount_cents) || 0), 0);
  }

  // 'issued' und faellig in der Vergangenheit. Bewusst eine Anzeigeregel und
  // kein gespeicherter Status — sonst muesste nachts jemand umstempeln.
  // Eine Storno-Gutschrift traegt cancels_invoice_id. Sie bleibt technisch
  // 'issued' — es gibt fuer sie keinen Zahlweg —, ist aber KEINE Forderung:
  // sie verrechnet sich mit der Rechnung, die sie storniert. Sie darf deshalb
  // nirgends als offen oder gar als ueberfaellig gelten.
  function invoiceIsCredit(inv) { return !!(inv && inv.cancels_invoice_id); }

  function invoiceIsOpen(inv) {
    return !!inv && inv.status === 'issued' && !invoiceIsCredit(inv);
  }

  function invoiceIsOverdue(inv) {
    if (!invoiceIsOpen(inv) || !inv.due_date) return false;
    return inv.due_date < dateKey(new Date());
  }

  /**
   * Sammelrechnung: die Dienste einer Klinik im Zeitraum, auch die schon
   * abgerechneten (mit Rechnungsnummer) — die Vorschau soll zeigen, warum ein
   * Dienst fehlt. Welche abrechenbar sind, entscheidet die Datenbank.
   */
  async function sammelrechnungDienste(recipientId, von, bis) {
    try {
      const { data, error } = await (await sb()).rpc('sammelrechnung_dienste', {
        p_recipient_id: recipientId, p_von: von, p_bis: bis
      });
      if (error) return { ok: false, error: error.message, dienste: [] };
      return { ok: true, dienste: data || [] };
    } catch(e) {
      console.error('[LPR] sammelrechnungDienste:', e);
      return { ok: false, error: 'Netzwerkfehler.', dienste: [] };
    }
  }

  /** Legt den Entwurf aus den angehakten Diensten an und gibt seine id zurueck. */
  async function sammelrechnungAnlegen(recipientId, von, bis, bookingIds) {
    try {
      const { data, error } = await (await sb()).rpc('sammelrechnung_anlegen', {
        p_recipient_id: recipientId, p_von: von, p_bis: bis, p_booking_ids: bookingIds
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data };
    } catch(e) {
      console.error('[LPR] sammelrechnungAnlegen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function listRecipients(includeInactive) {
    try {
      const client = await sb();
      // nachweis_art kommt aus rv1, stufe_und_station aus BA. Fehlt eine Spalte noch
      // (Push vor Migration), wird ohne beide geladen — dann verhalten sich alle
      // Empfaenger wie 'keiner'.
      const abfrage = mitArt => {
        let q = client
          .from('billing_recipients')
          .select('id, name, address, postal_code, city, contact_person, customer_ref, email, payment_days, clinic_id, shift_price_cents, active'
                  + (mitArt ? ', nachweis_art, stufe_und_station' : ''))
          .order('name', { ascending: true });
        if (!includeInactive) q = q.eq('active', true);
        return q;
      };
      let { data, error } = await abfrage(true);
      if (spalteFehlt(error)) ({ data, error } = await abfrage(false));
      if (error) return { ok: false, error: error.message, recipients: [] };
      return { ok: true, recipients: data || [] };
    } catch(e) {
      console.error('[LPR] listRecipients:', e);
      return { ok: false, error: 'Netzwerkfehler.', recipients: [] };
    }
  }

  // Ein Aufruf fuer Anlegen und Aendern: mit id wird aktualisiert, ohne angelegt.
  async function saveRecipient(rec) {
    if (!rec || !String(rec.name || '').trim()) {
      return { ok: false, error: 'Name ist Pflicht.' };
    }
    const row = {
      name:           String(rec.name).trim(),
      address:        rec.address || null,
      postal_code:    rec.postal_code || null,
      city:           rec.city || null,
      contact_person: rec.contact_person || null,
      customer_ref:   rec.customer_ref || null,
      email:          rec.email || null,
      payment_days:   Number(rec.payment_days) > 0 ? Number(rec.payment_days) : 14,
      shift_price_cents: (rec.shift_price_cents === '' || rec.shift_price_cents == null)
                            ? null : Number(rec.shift_price_cents)
    };
    // Das Formular kennt die Klinik-Zuordnung nicht. Frueher wurde sie hier bei
    // jedem Speichern auf null gesetzt, und die Sammelrechnung fand die Klinik nicht mehr.
    if (rec.clinic_id !== undefined) row.clinic_id = rec.clinic_id || null;
    if (rec.stufe_und_station !== undefined) row.stufe_und_station = !!rec.stufe_und_station;
    // Nur mitschicken, wenn gesetzt: andere Aufrufer kennen das Feld nicht.
    if (rec.nachweis_art !== undefined) {
      if (!['keiner', 'digital', 'papier', 'mail'].includes(rec.nachweis_art)) return { ok: false, error: 'Unbekannte Art des Zeitnachweises.' };
      row.nachweis_art = rec.nachweis_art;
    }
    try {
      const client = await sb();
      const q = rec.id
        ? client.from('billing_recipients').update(row).eq('id', rec.id)
        : client.from('billing_recipients').insert(row);
      const { data, error } = await q.select().single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, recipient: data };
    } catch(e) {
      console.error('[LPR] saveRecipient:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Empfaenger werden nie geloescht — an ihnen haengen Rechnungen.
  async function setRecipientActive(id, active) {
    try {
      const { error } = await (await sb())
        .from('billing_recipients').update({ active: !!active }).eq('id', id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] setRecipientActive:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // PostgREST liefert nur, was hier steht. Fehlt eine Spalte, ist sie im Browser
  // still undefined — der Beleg druckt sie dann nie, ohne dass etwas meckert.
  const INVOICE_COLS_BASIS = 'id, invoice_no, status, recipient_id, recipient_snapshot, invoice_date, ' +
    'service_from, service_to, due_date, tax_mode, tax_rate, tax_note, intro_text, ' +
    'subtotal_cents, tax_cents, total_cents, care_share_cents, paid_on, ' +
    'cancels_invoice_id, cancelled_by_invoice_id, created_at, issued_at, ' +
    // Migration AT (07.10.2026) — auf PROD, bevor dieser Code live ging.
    'erloeskonto, ust_pflichtig';

  // Felder aus der Migration vom 23.08.2026 (Betreff, Kostenvoranschlag,
  // Begleitschreiben). Sie stehen getrennt, weil sie fehlen koennen — siehe
  // unten.
  // vermerk_kasse: Migration BZ1 (19.11.2026). Haengt bewusst an derselben
  // Rueckfall-Gruppe — fehlt die Spalte, bleiben Brief und Vermerk gemeinsam aus,
  // statt dass jedes Speichern scheitert. Reihenfolge deshalb: erst Migration, dann Push.
  const INVOICE_COLS_BRIEF = 'betreff, kv_datum, mit_brief, brief, vermerk_kasse';

  /* ── WARUM DIESE KLAMMER ──────────────────────────────────────────────────
     Die Datenbank wird von Hand im Dashboard migriert, das Frontend geht beim
     Push automatisch live. Zwischen beidem liegen im besten Fall Minuten. In
     dieser Zeit fragt eine neue app.js Spalten ab, die es noch nicht gibt —
     PostgREST antwortet dann mit 42703 und JEDE Rechnungsseite bleibt leer,
     auch die Uebersicht.

     Deshalb wird die erste Abfrage mit den neuen Spalten versucht; scheitert
     sie an einer fehlenden Spalte, merkt sich das Modul das und arbeitet ohne
     sie weiter. Fehlen tun dann nur die neuen Felder, nicht die Rechnungen.
     Nach der Migration genuegt ein Neuladen.

     `null` heisst: noch nicht geprueft. */
  let _hatBriefFelder = null;

  function invoiceCols() {
    return _hatBriefFelder === false
      ? INVOICE_COLS_BASIS
      : INVOICE_COLS_BASIS + ', ' + INVOICE_COLS_BRIEF;
  }

  const ITEM_COLS_BASIS = 'id, pos, quantity, description, period_text, unit_price_cents, amount_cents';
  function itemCols() {
    return _hatBriefFelder === false
      ? ITEM_COLS_BASIS
      : 'id, pos, quantity, description, detail_text, nachweis_text, period_text, unit_price_cents, amount_cents, booking_id';
  }

  /** Meldet PostgREST eine unbekannte Spalte? Dann fehlt die Migration. */
  function spalteFehlt(error) {
    if (!error) return false;
    return error.code === '42703' || /column .* does not exist/i.test(error.message || '');
  }

  /**
   * Fuehrt `bauen(cols)` aus und wiederholt es einmal ohne die neuen Spalten,
   * falls die Datenbank sie noch nicht kennt.
   */
  async function mitSpaltenrueckfall(bauen) {
    let res = await bauen();
    if (spalteFehlt(res.error) && _hatBriefFelder !== false) {
      console.warn('[LPR] Rechnungsfelder aus der Migration vom 23.08.2026 fehlen noch — '
                 + 'Betreff, Kostenvoranschlag und Begleitschreiben bleiben ausgeblendet.');
      _hatBriefFelder = false;
      res = await bauen();
    } else if (!res.error && _hatBriefFelder === null) {
      _hatBriefFelder = true;
    }
    return res;
  }

  /** Fuer die Oberflaeche: sind die neuen Felder benutzbar? */
  function hatBriefFelder() { return _hatBriefFelder !== false; }

  async function listInvoices(filter) {
    const f = filter || {};
    try {
      const client = await sb();
      const { data, error } = await mitSpaltenrueckfall(() => {
        let q = client
          .from('invoices')
          .select(invoiceCols() + ', billing_recipients(name)')
          .order('invoice_date', { ascending: false })
          .order('created_at', { ascending: false });
        if (f.year)        q = q.gte('invoice_date', f.year + '-01-01').lte('invoice_date', f.year + '-12-31');
        if (f.status)      q = q.eq('status', f.status);
        if (f.recipientId) q = q.eq('recipient_id', f.recipientId);
        return q;
      });
      if (error) return { ok: false, error: error.message, invoices: [] };
      const invoices = (data || []).map(i => ({
        ...i,
        recipient_name: (i.billing_recipients && i.billing_recipients.name) || '—'
      }));
      return { ok: true, invoices };
    } catch(e) {
      console.error('[LPR] listInvoices:', e);
      return { ok: false, error: 'Netzwerkfehler.', invoices: [] };
    }
  }

  async function getInvoice(id) {
    try {
      const client = await sb();
      // Erst die Rechnung — sie stellt fest, ob die neuen Spalten da sind. Die
      // Positionen danach, damit sie dieselbe Antwort schon kennen und nicht
      // ein zweites Mal ins Leere greifen.
      const invRes = await mitSpaltenrueckfall(() =>
        client.from('invoices').select(invoiceCols() + ', billing_recipients(*)').eq('id', id).maybeSingle());
      const itemRes = await mitSpaltenrueckfall(() =>
        client.from('invoice_items').select(itemCols())
              .eq('invoice_id', id).order('pos', { ascending: true }));
      if (invRes.error)  return { ok: false, error: invRes.error.message };
      if (!invRes.data)  return { ok: false, error: 'Rechnung nicht gefunden.' };
      if (itemRes.error) return { ok: false, error: itemRes.error.message };
      const inv = invRes.data;
      // Ab 'issued' gilt der eingefrorene Snapshot, vorher die Live-Anschrift.
      const recipient = inv.recipient_snapshot || inv.billing_recipients || null;
      return { ok: true, invoice: inv, recipient, items: itemRes.data || [] };
    } catch(e) {
      console.error('[LPR] getInvoice:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function createInvoice(patch) {
    if (!patch || !patch.recipient_id) return { ok: false, error: 'Empfänger fehlt.' };
    try {
      const { data, error } = await (await sb())
        .from('invoices')
        .insert({
          recipient_id: patch.recipient_id,
          invoice_date: patch.invoice_date || dateKey(new Date()),
          intro_text:   patch.intro_text || null
        })
        .select(invoiceCols()).single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, invoice: data };
    } catch(e) {
      console.error('[LPR] createInvoice:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Eine festgeschriebene Rechnung zurueck in den Entwurf.
   *
   * Die Datenbankfunktion gibt es seit dem 17.08.2026, aufgerufen hat sie bis
   * zum 23.08.2026 niemand — es fehlte schlicht der Knopf. Sie prueft selbst,
   * dass die Rechnung offen ist, im Papierkorb nicht liegt, kein Storno daran
   * haengt und dass ihre Nummer die zuletzt vergebene war; sonst bleibt nur der
   * Storno. Beim Wiederoeffnen fallen Nummer, Zahlungsziel und der eingefrorene
   * Empfaenger-Schnappschuss weg, der Zaehler geht einen Schritt zurueck.
   *
   * Gedacht ist das ausschliesslich fuer Rechnungen, die das Haus noch nicht
   * verlassen haben: dort gibt es beim Empfaenger nichts zu berichtigen.
   */
  async function reopenInvoice(id) {
    try {
      const { data, error } = await (await sb()).rpc('reopen_invoice', { p_id: id });
      if (error) return { ok: false, error: error.message };
      return { ok: true, invoice: _rpcRow(data) };
    } catch(e) {
      console.error('[LPR] reopenInvoice:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function updateInvoiceDraft(id, patch) {
    const allowed = ['recipient_id','invoice_date','service_from','service_to','due_date',
                     'tax_mode','tax_rate','tax_note','intro_text','care_share_cents',
                     'erloeskonto','ust_pflichtig']
                     // Nur mitschicken, wenn die Migration durch ist — sonst
                     // wiese PostgREST das ganze Update zurueck und der Entwurf
                     // liesse sich gar nicht mehr speichern.
                     .concat(hatBriefFelder() ? ['betreff','kv_datum','mit_brief','brief','vermerk_kasse'] : []);
    const row = {};
    // Leerer Hinweis ist Absicht (sonstige Einnahmen) — tax_note ist not null.
    allowed.forEach(k => { if (patch && k in patch) row[k] = patch[k] === '' && k !== 'tax_note' ? null : patch[k]; });
    if (!Object.keys(row).length) return { ok: true };
    try {
      const client = await sb();
      let { data, error } = await client
        .from('invoices').update(row).eq('id', id).select(invoiceCols()).single();
      if (error) return { ok: false, error: error.message };
      // Dieselbe Falle wie im Kassenbuch: Wer AUF Reisen umstellt und sofort
      // "steuerfrei" waehlt, bringt den abgeleiteten Wert des alten Kontos mit;
      // der Trigger setzt dann true. Einmal nachschreiben.
      if (row.erloeskonto === 'erloes_reisen' && 'ust_pflichtig' in row && data.ust_pflichtig !== row.ust_pflichtig) {
        ({ data, error } = await client.from('invoices')
          .update({ ust_pflichtig: row.ust_pflichtig }).eq('id', id).select(invoiceCols()).single());
        if (error) return { ok: false, error: error.message };
      }
      return { ok: true, invoice: data };
    } catch(e) {
      console.error('[LPR] updateInvoiceDraft:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Positionen werden als Ganzes ersetzt. Das haelt die Reihenfolge sauber und
  // spart eine Differenzlogik im Browser; es sind nie viele Zeilen.
  async function saveInvoiceItems(invoiceId, items) {
    try {
      const client = await sb();
      const { error: delErr } = await client.from('invoice_items').delete().eq('invoice_id', invoiceId);
      if (delErr) return { ok: false, error: delErr.message };
      const rows = (items || []).map((it, idx) => ({
        invoice_id:       invoiceId,
        pos:              idx + 1,
        quantity:         qtyToNumber(it.quantity) || 0,
        description:      String(it.description || '').trim(),
        period_text:      it.period_text || null,
        unit_price_cents: Number(it.unit_price_cents) || 0,
        amount_cents:     itemAmountCents(it.quantity, it.unit_price_cents),
        // Die Position einer Sammelrechnung kennt ihren Dienst. Speichern loescht
        // und schreibt alle Positionen neu — ohne diese Zeile waere die
        // Verknuepfung nach dem ersten Speichern im Editor weg, und der Dienst
        // gaelte wieder als nicht abgerechnet.
        booking_id:       it.booking_id || null
      })).filter(r => r.description);
      // Dieselbe Ruecksicht wie oben: vor der Migration kennt die Tabelle die
      // beiden Textspalten nicht, und ein Insert damit schluege komplett fehl.
      if (hatBriefFelder()) {
        rows.forEach((r, idx) => {
          r.detail_text   = items[idx] && items[idx].detail_text   || null;
          r.nachweis_text = items[idx] && items[idx].nachweis_text || null;
        });
      }
      if (!rows.length) return { ok: true, items: [] };
      const { data, error } = await client.from('invoice_items').insert(rows).select();
      if (error) return { ok: false, error: error.message };
      return { ok: true, items: data || [] };
    } catch(e) {
      console.error('[LPR] saveInvoiceItems:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function deleteInvoiceDraft(id) {
    try {
      const { error } = await (await sb()).from('invoices').delete().eq('id', id).eq('status', 'draft');
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] deleteInvoiceDraft:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function issueInvoice(id) {
    try {
      const { data, error } = await (await sb()).rpc('issue_invoice', { p_id: id });
      if (error) return { ok: false, error: error.message };
      return { ok: true, invoice: data };
    } catch(e) {
      console.error('[LPR] issueInvoice:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Kopfdaten einer anderen Rechnung: der Bezug, auf den sich eine Gutschrift
  // beruft. Bewusst schmal — der ganze Beleg waere dafuer Ballast.
  async function getInvoiceRef(id) {
    try {
      const { data, error } = await (await sb())
        .from('invoices').select('id, invoice_no, invoice_date, status')
        .eq('id', id).maybeSingle();
      if (error) return { ok: false, error: error.message };
      return { ok: true, invoice: data };
    } catch(e) {
      console.error('[LPR] getInvoiceRef:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function cancelInvoice(id, reason) {
    try {
      const { data, error } = await (await sb())
        .rpc('cancel_invoice', { p_id: id, p_reason: reason || '' });
      if (error) return { ok: false, error: error.message };
      return { ok: true, invoice: data };
    } catch(e) {
      console.error('[LPR] cancelInvoice:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function markInvoicePaid(id, paidOn) {
    try {
      const { error } = await (await sb())
        .from('invoices')
        .update({ status: 'paid', paid_on: paidOn || dateKey(new Date()) })
        .eq('id', id).eq('status', 'issued');
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] markInvoicePaid:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Kassenbuch ─────────────────────────────────────────────────────────
  // Der Kontoauszug ist die Wahrheit: jede Bewegung des Vereinskontos wird
  // einmal erfasst und danach nicht mehr veraendert. Gelesen und zerlegt wird
  // die CSV im Browser (kassenbuch-csv.js) — hier geht es nur noch um die
  // Datenbank.

  const KASSENBUCH_COLS =
    'id, konto_iban, buchungstag, valuta, buchungstext, verwendungszweck, ' +
    'gegenpartei, betrag_cents, fingerabdruck, invoice_id, claim_id, ' +
    'kostenart, sphaere, beleg_url, notiz, importiert_am, erloeskonto, ust_pflichtig, ' +
    'mitglied_id, beitrag_jahr';

  async function kassenbuchListe(filter) {
    // Kein Rollencheck ueber "eingeloggt" hinaus: Wer die Zeilen sehen darf,
    // entscheidet RLS — Vorstand oder Kassenpruefer. Ein zusaetzlicher Check im
    // Frontend wuerde nur sperren, was die Datenbank erlaubt.
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht angemeldet.', buchungen: [] };
    const f = filter || {};
    try {
      let q = (await sb()).from('bank_buchungen').select(KASSENBUCH_COLS)
        .order('buchungstag', { ascending: false });
      if (f.jahr) q = q.gte('buchungstag', f.jahr + '-01-01').lte('buchungstag', f.jahr + '-12-31');
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message, buchungen: [] };
      return { ok: true, buchungen: data || [] };
    } catch(e) {
      console.error('[LPR] kassenbuchListe:', e);
      return { ok: false, error: 'Netzwerkfehler.', buchungen: [] };
    }
  }

  /**
   * Welche dieser Fingerabdruecke kennt die Datenbank schon?
   *
   * Grundlage der Vorschau: Der Vorstand soll VOR dem Schreiben sehen, was neu
   * ist. In Bloecken, weil `in.(…)` als Abfrageparameter in der URL landet und
   * ein ganzes Jahr Kontoauszug die Laengengrenze reisst.
   */
  async function kassenbuchBekannteAbdruecke(abdruecke) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', bekannt: [] };
    const liste = Array.from(new Set(abdruecke || []));
    const bekannt = [];
    try {
      const client = await sb();
      for (let i = 0; i < liste.length; i += 200) {
        const teil = liste.slice(i, i + 200);
        const { data, error } = await client.from('bank_buchungen')
          .select('fingerabdruck').in('fingerabdruck', teil);
        if (error) return { ok: false, error: error.message, bekannt: [] };
        (data || []).forEach(r => bekannt.push(r.fingerabdruck));
      }
      return { ok: true, bekannt };
    } catch(e) {
      console.error('[LPR] kassenbuchBekannteAbdruecke:', e);
      return { ok: false, error: 'Netzwerkfehler.', bekannt: [] };
    }
  }

  /**
   * Schreibt neue Buchungen. `ignoreDuplicates` haengt am eindeutigen
   * Fingerabdruck: Wer dieselbe Datei zweimal hochlaedt, legt nichts doppelt
   * an — auch dann nicht, wenn die Vorschau zwischendurch veraltet ist.
   */
  async function kassenbuchImport(zeilen) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', neu: 0 };
    const rows = (zeilen || []).map(z => ({
      konto_iban:       z.konto_iban,
      buchungstag:      z.buchungstag,
      valuta:           z.valuta,
      buchungstext:     z.buchungstext,
      verwendungszweck: z.verwendungszweck,
      gegenpartei:      z.gegenpartei,
      betrag_cents:     z.betrag_cents,
      fingerabdruck:    z.fingerabdruck
    }));
    if (!rows.length) return { ok: true, neu: 0 };
    try {
      const { data, error } = await (await sb()).from('bank_buchungen')
        .upsert(rows, { onConflict: 'fingerabdruck', ignoreDuplicates: true })
        .select('id');
      if (error) return { ok: false, error: error.message, neu: 0 };
      return { ok: true, neu: (data || []).length };
    } catch(e) {
      console.error('[LPR] kassenbuchImport:', e);
      return { ok: false, error: 'Netzwerkfehler.', neu: 0 };
    }
  }

  /**
   * Die Vorgaenge, gegen die eine Buchung zugeordnet werden kann.
   *
   * Beides kommt aus den vorhandenen Lesewegen — eine eigene Abfrage waere eine
   * zweite Wahrheit darueber, was eine Rechnung oder ein Antrag ist. Entwuerfe
   * bleiben draussen: was nie festgeschrieben wurde, kann auch nicht bezahlt
   * worden sein.
   */
  async function kassenbuchVorgaenge() {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', rechnungen: [], antraege: [] };
    const [r, c] = await Promise.all([listInvoices({}), adminListClaims()]);
    if (!r.ok) return { ok: false, error: r.error, rechnungen: [], antraege: [] };
    if (!c.ok) return { ok: false, error: c.error, rechnungen: [], antraege: [] };
    return {
      ok: true,
      rechnungen: r.invoices.filter(i => i.invoice_no).map(i => ({
        id: i.id, invoice_no: i.invoice_no, invoice_date: i.invoice_date,
        total_cents: i.total_cents, recipient_name: i.recipient_name, status: i.status,
        erloeskonto: i.erloeskonto, ust_pflichtig: i.ust_pflichtig,
        // fuer den Export an die Steuerberaterin
        betreff: i.betreff, paid_on: i.paid_on,
        cancels_invoice_id: i.cancels_invoice_id, cancelled_by_invoice_id: i.cancelled_by_invoice_id
      })),
      antraege: c.claims.map(a => ({
        id: a.id, beleg_nr: a.beleg_nr, amount: a.amount,
        user_name: a.user_name, status: a.status, paid_at: a.paid_at
      }))
    };
  }

  /**
   * Setzt die Zuordnung einer Buchung — und nur EINE.
   *
   * Die jeweils anderen Felder werden mitgeleert, damit nie zwei Belege
   * nebeneinander stehen. Ein leeres Objekt loest die Zuordnung wieder.
   */
  async function kassenbuchZuordnen(id, zuordnung) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const z = zuordnung || {};
    const patch = {
      invoice_id: z.invoice_id || null,
      claim_id:   z.claim_id   || null,
      kostenart:  z.kostenart  || null,
      sphaere:    z.sphaere    || null,
      beleg_url:  z.beleg_url  || null,
      notiz:      z.notiz      || null,
      // Das Flag leitet der Trigger aus dem Konto ab; gewaehlt wird es nur bei
      // Reisen ("steuerfrei, Pflegekasse traegt die Kosten" = false).
      erloeskonto:   z.erloeskonto || null,
      ust_pflichtig: z.erloeskonto === 'erloes_reisen' ? z.ust_pflichtig !== false : null,
      // Mitgliedsbeitrag: Mitglied + Jahr, immer zusammen (Check in der DB)
      mitglied_id:   z.mitglied_id || null,
      beitrag_jahr:  z.mitglied_id ? (z.beitrag_jahr || null) : null
    };
    if (patch.invoice_id && patch.claim_id) {
      return { ok: false, error: 'Eine Buchung gehört zu höchstens einem Vorgang.' };
    }
    try {
      const client = await sb();
      let { data, error } = await client.from('bank_buchungen')
        .update(patch).eq('id', id).select(KASSENBUCH_COLS).maybeSingle();
      if (error) return { ok: false, error: error.message };
      // Wer AUF Reisen umstellt, bringt den abgeleiteten Wert des alten Kontos
      // mit — der Trigger wertet ihn bewusst nicht als Wahl und setzt true.
      // Ist "steuerfrei" gewaehlt, deshalb einmal nachschreiben: jetzt steht
      // das Konto schon auf Reisen, und der Wert gilt als gewaehlt.
      if (data && patch.erloeskonto === 'erloes_reisen' && data.ust_pflichtig !== patch.ust_pflichtig) {
        ({ data, error } = await client.from('bank_buchungen')
          .update({ ust_pflichtig: patch.ust_pflichtig }).eq('id', id)
          .select(KASSENBUCH_COLS).maybeSingle());
        if (error) return { ok: false, error: error.message };
      }
      // Zurueckgelesen statt auf "1 Zeile" vertraut: in diesem Projekt setzen
      // stille Schutztrigger schon oefter Werte zurueck, ohne zu meckern.
      return { ok: true, buchung: data };
    } catch(e) {
      console.error('[LPR] kassenbuchZuordnen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Einen Eingang als Mitgliedsbeitrag verbuchen. Beitraege sind ideeller
   * Bereich und gehoeren auf "Sonstige Einnahmen", nicht auf eines der drei
   * Erloeskonten (Briefing Mitgliederschreiben, 03.11.2026).
   */
  function kassenbuchBeitragZuordnen(id, mitgliedId, jahr, alt) {
    // Eine schon verbuchte Zeile behaelt Beleg und eigene Notiz.
    const a = alt || {};
    return kassenbuchZuordnen(id, {
      mitglied_id: mitgliedId, beitrag_jahr: jahr,
      erloeskonto: 'sonstige', sphaere: 'ideell',
      beleg_url: a.beleg_url || null, notiz: a.notiz || ('Mitgliedsbeitrag ' + jahr)
    });
  }

  // ── Mitglieder: Aufnahmeantrag + Beitrag ───────────────────────────────
  // Mitglied ist, wer freigegeben ist und eine Vereinsnummer hat — Kliniken
  // haben ein Konto, sind aber keine Mitglieder.
  async function mitgliederListe() {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.', mitglieder: [] };
    try {
      const client = await sb();
      const [p, u] = await Promise.all([
        client.from('profiles')
          .select('id, full_name, email, vereinsnummer, role, status')
          .eq('status', 'approved').neq('role', 'clinic').not('vereinsnummer', 'is', null)
          // Das Vorstandspostfach hat ein eigenes Konto (Nr. 001), ist aber keine Person.
          .neq('email', 'vorstand@lebenpflegenreisen.de')
          .order('full_name', { ascending: true }),
        client.from('mitglied_unterlagen')
          .select('profile_id, antrag_fassung, antrag_eingang, zahlweise, scan_url, notiz, geaendert_am')
      ]);
      if (p.error) return { ok: false, error: p.error.message, mitglieder: [] };
      if (u.error) return { ok: false, error: u.error.message, mitglieder: [] };
      const zu = {};
      (u.data || []).forEach(r => { zu[r.profile_id] = r; });
      return { ok: true, mitglieder: (p.data || []).map(m => Object.assign({}, m, { unterlagen: zu[m.id] || null })) };
    } catch(e) {
      console.error('[LPR] mitgliederListe:', e);
      return { ok: false, error: 'Netzwerkfehler.', mitglieder: [] };
    }
  }

  /** Antragseingang speichern; antrag_eingang null nimmt den Haken wieder weg. */
  async function mitgliedUnterlagenSpeichern(profileId, d) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const row = {
      profile_id:     profileId,
      antrag_fassung: '2026-11',
      antrag_eingang: d.antrag_eingang || null,
      zahlweise:      d.zahlweise || null,
      scan_url:       (d.scan_url || '').trim() || null,
      notiz:          (d.notiz || '').trim() || null
    };
    try {
      const { data, error } = await (await sb()).from('mitglied_unterlagen')
        .upsert(row, { onConflict: 'profile_id' })
        .select('profile_id, antrag_fassung, antrag_eingang, zahlweise, scan_url, notiz, geaendert_am')
        .maybeSingle();
      if (error) return { ok: false, error: error.message };
      if (!data || data.antrag_eingang !== row.antrag_eingang) {
        return { ok: false, error: 'Nicht gespeichert — bitte neu laden.' };
      }
      return { ok: true, unterlagen: data };
    } catch(e) {
      console.error('[LPR] mitgliedUnterlagenSpeichern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Kleinunternehmer-Ampel: je Jahr eine Zeile aus v_ust_umsatz.
   *
   * Die Sicht laeuft als Aufrufer — Vorstand und Kassenpruefung sehen dieselben
   * Zahlen wie im Kassenbuch, alle anderen eine leere Liste.
   */
  async function ustUmsatz() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht angemeldet.', zeilen: [] };
    try {
      const { data, error } = await (await sb()).from('v_ust_umsatz').select('*').order('jahr');
      if (error) return { ok: false, error: error.message, zeilen: [] };
      return { ok: true, zeilen: data || [] };
    } catch(e) {
      console.error('[LPR] ustUmsatz:', e);
      return { ok: false, error: 'Netzwerkfehler.', zeilen: [] };
    }
  }

  // Kontostaende fuer den Saldo-Abgleich. Der Kontoauszug bringt keinen Stand
  // mit, also tippt ihn der Vorstand je Stichtag ab — erst der Vergleich mit
  // dem gerechneten Stand beweist, dass keine Buchung fehlt.
  async function kassenbuchStaende() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht angemeldet.', staende: [] };
    try {
      const { data, error } = await (await sb()).from('kontostaende')
        .select('id, konto_iban, stichtag, stand_cents, notiz')
        .order('stichtag', { ascending: true });
      if (error) return { ok: false, error: error.message, staende: [] };
      return { ok: true, staende: data || [] };
    } catch(e) {
      console.error('[LPR] kassenbuchStaende:', e);
      return { ok: false, error: 'Netzwerkfehler.', staende: [] };
    }
  }

  async function kassenbuchStandSetzen(stand) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    const z = stand || {};
    if (!z.stichtag) return { ok: false, error: 'Bitte einen Stichtag angeben.' };
    if (!Number.isFinite(Number(z.stand_cents))) return { ok: false, error: 'Bitte einen Kontostand angeben.' };
    try {
      // upsert auf (konto_iban, stichtag): ein zweiter Eintrag zum selben Tag
      // ersetzt den ersten, statt zwei Wahrheiten nebeneinanderzustellen.
      const { data, error } = await (await sb()).from('kontostaende')
        .upsert({
          konto_iban:  z.konto_iban || '',
          stichtag:    z.stichtag,
          stand_cents: Math.round(Number(z.stand_cents)),
          notiz:       z.notiz || null
        }, { onConflict: 'konto_iban,stichtag' })
        .select('id, konto_iban, stichtag, stand_cents, notiz').maybeSingle();
      if (error) return { ok: false, error: error.message };
      return { ok: true, stand: data };
    } catch(e) {
      console.error('[LPR] kassenbuchStandSetzen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function kassenbuchStandLoeschen(id) {
    const s = getSession();
    if (!s || s.role !== 'admin') return { ok: false, error: 'Nur für den Vorstand.' };
    try {
      const { error } = await (await sb()).from('kontostaende').delete().eq('id', id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] kassenbuchStandLoeschen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Kassenpruefung ─────────────────────────────────────────────────────
  // Das Pruefrecht ist KEINE Rolle: die Rollen des Portals schliessen einander
  // aus, und die Kassenpruefer sind zugleich Ehrenamtliche mit eigenen
  // Antraegen. Es haengt deshalb als Zusatzrecht am Profil.
  //
  // Abgefragt wird es per RPC und nicht aus der Session: die Session entsteht
  // beim Login aus einem festen Spaltenset. Waere die Spalte dort drin, haette
  // ein Push vor der Migration JEDEN Login zerlegt, nicht nur diese Seite.

  let _pruefRecht = null;
  async function pruefRecht(force) {
    if (_pruefRecht !== null && !force) return _pruefRecht;
    const s = getSession();
    if (!s) return (_pruefRecht = false);
    if (s.role === 'admin') return (_pruefRecht = true);
    try {
      const { data, error } = await (await sb()).rpc('is_kassenpruefer');
      if (error) { console.warn('[LPR] pruefRecht:', error.message); return (_pruefRecht = false); }
      return (_pruefRecht = data === true);
    } catch(e) {
      console.error('[LPR] pruefRecht:', e);
      return (_pruefRecht = false);
    }
  }

  /**
   * Alles, was die Kassenpruefung braucht, in einem Rutsch.
   *
   * Namen kommen aus der engen Sicht v_pruefung_namen und NICHT aus profiles:
   * RLS begrenzt Zeilen, nicht Spalten — ein Leserecht auf profiles gaebe der
   * Pruefung alle 36 Spalten jeder Person.
   */
  async function pruefungDaten() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht angemeldet.' };
    try {
      const client = await sb();
      const [buchungen, staende, rechnungen, antraege, namen] = await Promise.all([
        client.from('bank_buchungen').select(KASSENBUCH_COLS).order('buchungstag', { ascending: false }),
        client.from('kontostaende').select('id, konto_iban, stichtag, stand_cents, notiz').order('stichtag'),
        client.from('invoices').select('id, invoice_no, invoice_date, total_cents, status, paid_on, recipient_snapshot, billing_recipients(name)')
              .not('invoice_no', 'is', null).order('invoice_date', { ascending: false }),
        client.from('claims').select('id, user_id, beleg_nr, amount, status, kind, auslage_art, source_type, submitted_at, paid_at, notes')
              .order('paid_at', { ascending: false, nullsFirst: false }),
        client.from('v_pruefung_namen').select('id, full_name')
      ]);
      const fehler = [buchungen, staende, rechnungen, antraege, namen].find(r => r.error);
      if (fehler) return { ok: false, error: fehler.error.message };

      const nameZu = {};
      (namen.data || []).forEach(n => { nameZu[n.id] = n.full_name; });

      return {
        ok: true,
        buchungen: buchungen.data || [],
        staende:   staende.data || [],
        rechnungen: (rechnungen.data || []).map(i => ({
          ...i,
          recipient_name: (i.billing_recipients && i.billing_recipients.name)
            || (i.recipient_snapshot && i.recipient_snapshot.name) || '—'
        })),
        antraege: (antraege.data || []).map(c => ({ ...c, user_name: nameZu[c.user_id] || '—' }))
      };
    } catch(e) {
      console.error('[LPR] pruefungDaten:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Leistungsvorlagen ──────────────────────────────────────────────────
  // Frei benannte Positionen, die in jede Rechnung eingefuegt werden koennen.
  // Eine Vorlage ist ein Vorschlag: die eingefuegte Position ist danach eine
  // ganz normale Zeile und wird nicht mit der Vorlage verknuepft.

  async function listItemTemplates() {
    try {
      const client = await sb();
      // Ueber den Rueckfall und nicht nur ueber hatBriefFelder(): die Vorlagen
      // werden auf rechnung.html geladen, bevor die Rechnungsabfrage
      // feststellen konnte, ob die Spalten da sind. Die Merkvariable stand dann
      // noch auf "unbekannt", detail_text ging trotzdem raus und der Nutzer sah
      // eine rote Meldung ueber eine fehlende Spalte. Am 23.08.2026 passiert.
      const { data, error } = await mitSpaltenrueckfall(() => client
        .from('invoice_item_templates')
        .select(hatBriefFelder() ? 'id, name, detail_text, unit_price_cents' : 'id, name, unit_price_cents')
        .order('name', { ascending: true }));
      if (error) return { ok: false, error: error.message, templates: [] };
      return { ok: true, templates: data || [] };
    } catch(e) {
      console.error('[LPR] listItemTemplates:', e);
      return { ok: false, error: 'Netzwerkfehler.', templates: [] };
    }
  }

  // Legt an oder aktualisiert den Preis, wenn es den Namen schon gibt.
  // Kein upsert: das loest in supabase-js nur auf echte Spalten auf, nicht auf
  // den Ausdruck lower(name). Und kein ilike-Filter, weil Namen '%' oder '_'
  // enthalten duerfen — die waeren dort Platzhalter. Der Katalog ist klein,
  // also wird er geladen und im Browser verglichen. Der eindeutige Index
  // bleibt als Absicherung gegen zwei gleichzeitige Speicherversuche.
  async function saveItemTemplate(tpl) {
    const name = String((tpl && tpl.name) || '').trim();
    if (!name) return { ok: false, error: 'Name ist Pflicht.' };
    const price = Number(tpl.unit_price_cents) || 0;
    // Die Beschreibung faehrt mit: sie ist bei wiederkehrenden Positionen
    // (Mietwagen, Kraftstoff, Parkgebuehren) jedes Mal fast derselbe Satz.
    const detail = hatBriefFelder() ? ((tpl.detail_text || '').trim() || null) : undefined;
    try {
      const client = await sb();
      // Mit id ist die Zeile bekannt — dann wird stur sie aktualisiert. Der
      // Namensweg wuerde eine inzwischen geloeschte Vorlage neu anlegen.
      let ziel = (tpl && tpl.id) ? { id: tpl.id } : null;
      if (!ziel) {
        const list = await listItemTemplates();
        if (!list.ok) return { ok: false, error: list.error };
        ziel = list.templates.find(t => t.name.toLowerCase() === name.toLowerCase()) || null;
      }
      const q = ziel
        ? client.from('invoice_item_templates')
                .update(detail === undefined ? { name, unit_price_cents: price }
                                             : { name, unit_price_cents: price, detail_text: detail })
                .eq('id', ziel.id)
        : client.from('invoice_item_templates')
                .insert(detail === undefined ? { name, unit_price_cents: price }
                                             : { name, unit_price_cents: price, detail_text: detail });
      const { data, error } = await q.select().single();
      if (error) {
        if (error.code === '23505') {
          return { ok: false, error: 'Es gibt schon eine Vorlage mit diesem Namen.' };
        }
        if (error.code === 'PGRST116') {
          return { ok: false, error: 'Diese Vorlage gibt es nicht mehr.' };
        }
        return { ok: false, error: error.message };
      }
      return { ok: true, template: data, updated: !!ziel };
    } catch(e) {
      console.error('[LPR] saveItemTemplate:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // Hart loeschen ist richtig: an einer Vorlage haengt nichts. Positionen auf
  // Rechnungen sind Kopien, keine Verweise.
  async function deleteItemTemplate(id) {
    try {
      // select() mitschicken: sonst meldet auch ein Loeschen von null Zeilen
      // Erfolg, und der Nutzer glaubt, die Vorlage sei weg.
      const { data, error } = await (await sb())
        .from('invoice_item_templates').delete().eq('id', id).select('id');
      if (error) return { ok: false, error: error.message };
      if (!data || !data.length) return { ok: false, error: 'Diese Vorlage gibt es nicht mehr.' };
      return { ok: true };
    } catch(e) {
      console.error('[LPR] deleteItemTemplate:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ══ Termine ════════════════════════════════════════════════════════════
  //
  // Lesen geht ueber RLS: der Vorstand sieht alles, ein Mitglied seinen
  // eigenen Termin und seine eigene Zeile. Geschrieben wird NIE direkt —
  // jede Aenderung an einer Antwort laeuft durch eine Funktion in der
  // Datenbank, weil RLS Zeilen begrenzt und keine Spalten.

  // Heisst listVereinsTermine statt listTermine: der Name listTermine ist
  // schon fuer die Kunden-Termine (bookings mit shift='termin') vergeben
  // und wird von admin-kunden.html aufgerufen — ein zweiter listTermine
  // wuerde die erste Funktion in strict mode still ueberschreiben, ohne
  // Fehler, und admin-kunden.html liefe mit falschen Daten.
  async function listVereinsTermine() {
    try {
      const { data, error } = await (await sb())
        .from('termine')
        .select('id, titel, beschreibung, datum, uhrzeit, ende_uhrzeit, ort, online_link, zielgruppe, status, antwort_bis, version, eingeladen_am, tagesordnung_offen')
        .order('datum', { ascending: true });
      if (error) return { ok: false, error: error.message, termine: [] };
      return { ok: true, termine: data || [] };
    } catch (e) {
      console.error('[LPR] listVereinsTermine:', e);
      return { ok: false, error: 'Netzwerkfehler.', termine: [] };
    }
  }

  async function saveTermin(t) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    const zeile = {
      titel:        t.titel,
      beschreibung: t.beschreibung || null,
      datum:        t.datum,
      uhrzeit:      t.uhrzeit || null,
      ende_uhrzeit: t.ende_uhrzeit || null,
      ort:          t.ort || null,
      online_link:  t.online_link || null,
      zielgruppe:   t.zielgruppe,
      antwort_bis:  t.antwort_bis || null,
      tagesordnung_offen: !!t.tagesordnung_offen,
    };
    try {
      const client = await sb();
      if (t.id) {
        const { error } = await client.from('termine').update(zeile).eq('id', t.id);
        if (error) return { ok: false, error: error.message };
        return { ok: true, id: t.id };
      }
      // Das Sitzungsobjekt heisst hier `id`, nicht `userId` — siehe setSession().
      zeile.created_by = s.id || null;
      const { data, error } = await client.from('termine').insert(zeile).select('id').single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data.id };
    } catch (e) {
      console.error('[LPR] saveTermin:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function listTerminEingeladene(terminId) {
    try {
      const { data, error } = await (await sb())
        .from('termin_eingeladene')
        .select('id, name, email, antwort, antwort_am, antwort_quelle, eingeladen_am, profile_id, probe, teilgenommen_am')
        .eq('termin_id', terminId)
        .order('name', { ascending: true });
      if (error) return { ok: false, error: error.message, eingeladene: [] };
      // Probezeilen sind ein Werkzeug, kein Gast: sie gehoeren in keine Liste
      // und in keinen Zaehler.
      return { ok: true, eingeladene: (data || []).filter(e => !e.probe) };
    } catch (e) {
      console.error('[LPR] listTerminEingeladene:', e);
      return { ok: false, error: 'Netzwerkfehler.', eingeladene: [] };
    }
  }

  /**
   * Ruft eine Termin-Funktion der Datenbank auf.
   *
   * WICHTIG: Ein Fehler kommt hier auf ZWEI Wegen zurueck. Entweder als
   * Postgres-Fehler in `error` — oder als ganz normale Antwort, die im Rumpf
   * `{"ok": false, "fehler": "..."}` traegt. Den zweiten Weg gehen alle
   * Antwort-Funktionen (termin_antwort, termin_antwort_im_portal,
   * termin_antwort_setzen), weil eine unmoegliche Antwort kein Programmfehler
   * ist. Wer nur `error` prueft, meldet dem Menschen Erfolg, waehrend nichts
   * gespeichert wurde.
   */
  const RPC_FEHLERTEXT = {
    antwort:          'Diese Antwort gibt es nicht.',
    nicht_moeglich:   'Der Termin nimmt gerade keine Antworten an — abgesagt, vorbei oder noch nicht eingeladen.',
    nicht_angemeldet: 'Du bist nicht angemeldet.',
    unbekannt:        'Diesen Eintrag gibt es nicht mehr.',
    nicht_offen:      'Für diesen Termin werden keine Tagesordnungspunkte angenommen.',
    titel_zu_kurz:    'Der Titel ist zu kurz — mindestens 3 Zeichen.',
    titel_zu_lang:    'Der Titel darf höchstens 200 Zeichen lang sein.',
    text_zu_lang:     'Die Begründung darf höchstens 2000 Zeichen lang sein.',
    zu_viele:         'Zu diesem Termin sind schon fünf Punkte eingereicht.',
  };

  async function rpcTermin(name, args, schluessel) {
    try {
      const { data, error } = await (await sb()).rpc(name, args);
      if (error) return { ok: false, error: error.message };
      if (data && typeof data === 'object' && data.ok === false) {
        return { ok: false, error: RPC_FEHLERTEXT[data.fehler] || 'Das hat nicht geklappt.', daten: data };
      }
      const antwort = { ok: true };
      if (schluessel) antwort[schluessel] = data;
      return antwort;
    } catch (e) {
      console.error('[LPR] ' + name + ':', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  const terminEingeladeneErzeugen = (id) =>
    rpcTermin('termin_eingeladene_erzeugen', { p_termin: id }, 'anzahl');

  const terminEingeladenenHinzufuegen = (id, name, email) =>
    rpcTermin('termin_eingeladener_hinzufuegen',
              { p_termin: id, p_name: name, p_email: email || null }, 'id');

  /** Bestehende Mitglieder per Profil-ID; Name und Mail kommen aus dem Profil. */
  const terminMitgliederHinzufuegen = (id, profilIds) =>
    rpcTermin('termin_mitglieder_hinzufuegen',
              { p_termin: id, p_profile: profilIds }, 'anzahl');

  const terminEinladungVerschicken = (id) =>
    rpcTermin('termin_einladung_verschicken', { p_termin: id }, 'anzahl');

  const terminProbeVerschicken = (id) =>
    rpcTermin('termin_probe_verschicken', { p_termin: id }, 'anzahl');

  const terminAenderungVerschicken = (id) =>
    rpcTermin('termin_aenderung_verschicken', { p_termin: id }, 'anzahl');

  const terminAbsagen = (id) =>
    rpcTermin('termin_absagen', { p_termin: id }, 'anzahl');

  // ── Nachricht zur Einladung (z. B. finale Tagesordnung) ─────────────────
  // Text und Anhang legt der Vorstand per SQL an (termin_nachrichten); hier
  // wird nur verschickt und nachgewiesen.
  async function listTerminNachrichten(terminId) {
    try {
      const { data, error } = await (await sb())
        .from('termin_nachrichten')
        .select('id, betreff, anhang_name, anhang_url, created_at, verschickt_am')
        .eq('termin_id', terminId)
        .order('created_at', { ascending: true });
      if (error) return { ok: false, error: error.message, nachrichten: [] };
      return { ok: true, nachrichten: data || [] };
    } catch (e) {
      console.error('[LPR] listTerminNachrichten:', e);
      return { ok: false, error: 'Netzwerkfehler.', nachrichten: [] };
    }
  }

  const terminNachrichtVerschicken = (id, probe) =>
    rpcTermin('termin_nachricht_verschicken', { p_nachricht: id, p_probe: !!probe }, 'anzahl');

  const terminNachrichtProtokoll = (id) =>
    rpcTermin('termin_nachricht_protokoll', { p_nachricht: id }, 'zeilen');

  const setTerminAntwortAdmin = (eingeladenerId, antwort) =>
    rpcTermin('termin_antwort_setzen',
              { p_eingeladener: eingeladenerId, p_antwort: antwort });

  /**
   * Vorstand hakt ab, dass jemand beim Termin war (Migration CS, 02.12.2026).
   * Bei Terminen mit "Einarbeitung" im Titel setzt die Datenbank damit den
   * Einarbeitungstag der Person, und die halbe Pauschale entsteht wie bisher.
   * Die Funktion liefert ihre Fehlertexte schon fertig formuliert in `fehler`.
   */
  async function setTerminTeilnahme(eingeladenerId, warDa) {
    try {
      const { data, error } = await (await sb()).rpc('termin_teilnahme_setzen',
        { p_eingeladener: eingeladenerId, p_war_da: !!warDa });
      if (error) return { ok: false, error: error.message };
      if (!data || data.ok !== true) return { ok: false, error: (data && data.fehler) || 'Das hat nicht geklappt.' };
      return { ok: true, einarbeitung: !!data.einarbeitung, einarbeitungAm: data.einarbeitung_am || null };
    } catch (e) {
      console.error('[LPR] setTerminTeilnahme:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  // ── Die beiden Wege, auf denen geantwortet wird ─────────────────────────

  /** Ohne Anmeldung, aus der Mail heraus. */
  const terminAnsehen = (token) =>
    rpcTermin('termin_ansehen', { p_token: token }, 'termin');

  const terminAntworten = (token, antwort) =>
    rpcTermin('termin_antwort', { p_token: token, p_antwort: antwort }, 'termin');

  /** Angemeldet, aus dem Portal heraus. */
  const setMeinTerminAntwort = (terminId, antwort) =>
    rpcTermin('termin_antwort_im_portal', { p_termin: terminId, p_antwort: antwort });

  /** Onboarding: eigener Stand (RPC mein_onboarding, legt die Zeile bei Bedarf an). */
  async function getMeinOnboarding() {
    try {
      const { data, error } = await (await sb()).rpc('mein_onboarding');
      if (error) return { ok: false, error: error.message };
      return { ok: true, stand: data || {} };
    } catch (e) { console.error('[LPR] getMeinOnboarding:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  // ── Bewerbungstag (montags 15:30, hoechstens 5) ───────────────────────
  // Regeln (Feiertage, Buchungsschluss Montag 12:00, Platzgrenze) prueft die
  // Datenbank; hier nur Aufruf und lesbare Fehlertexte.
  const BEWERBUNGSTAG_FEHLER = {
    nicht_dran:    'Den Bewerbungstag kannst du nur in Schritt 2 deines Onboardings buchen.',
    kein_montag:   'Bewerbungstag ist nur montags.',
    vorbei:        'Für diesen Montag ist die Buchung schon geschlossen (Montag 12 Uhr).',
    zu_weit:       'So weit im Voraus geht es noch nicht — höchstens sechs Wochen.',
    faellt_aus:    'An diesem Montag findet kein Bewerbungstag statt.',
    ausgebucht:    'Dieser Montag ist leider gerade ausgebucht.',
    fest:          'Dein Termin ist heute — ab 12 Uhr lässt er sich nicht mehr ändern.',
    keine_buchung: 'Es gibt keine offene Buchung.',
  };
  async function rpcBewerbungstag(name, args) {
    try {
      const { data, error } = await (await sb()).rpc(name, args || {});
      if (error) return { ok: false, error: error.message };
      if (data && typeof data === 'object' && data.ok === false) {
        return { ok: false, fehler: data.fehler, error: BEWERBUNGSTAG_FEHLER[data.fehler] || 'Das hat nicht geklappt.' };
      }
      return { ok: true, daten: data };
    } catch (e) {
      console.error('[LPR] ' + name + ':', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }
  const getBewerbungstag        = () => rpcBewerbungstag('bewerbungstag_freie_termine');
  const bewerbungstagBuchen     = (datum) => rpcBewerbungstag('bewerbungstag_buchen', { p_datum: datum });
  const bewerbungstagAbsagen    = () => rpcBewerbungstag('bewerbungstag_absagen');
  const getBewerbungstagUebersicht = () => rpcBewerbungstag('bewerbungstag_uebersicht');
  const bewerbungstagEintragen  = (userId, datum) => rpcBewerbungstag('bewerbungstag_eintragen', { p_user: userId, p_datum: datum });
  const bewerbungstagAbsagenVorstand = (buchungId) => rpcBewerbungstag('bewerbungstag_absagen_vorstand', { p_buchung: buchungId });
  const bewerbungstagSperren    = (datum, grund) => rpcBewerbungstag('bewerbungstag_sperren_setzen', { p_datum: datum, p_grund: grund || '' });
  const bewerbungstagEntsperren = (datum) => rpcBewerbungstag('bewerbungstag_sperre_aufheben', { p_datum: datum });

  // ── Onboarding: Vorstand ──────────────────────────────────────────────
  // Die Rechte prueft die Datenbank (is_board() in jeder RPC); hier nur Aufruf.

  /** Alle Bewerbenden im Onboarding mit Schritt und Checkliste (RPC onboarding_uebersicht). */
  async function getOnboardingUebersicht() {
    try {
      const { data, error } = await (await sb()).rpc('onboarding_uebersicht');
      if (error) return { ok: false, error: error.message };
      return { ok: true, personen: data || [] };
    } catch (e) { console.error('[LPR] getOnboardingUebersicht:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Ein Datum der Checkliste setzen. Erlaubte Felder prueft die RPC onboarding_setzen. */
  async function onboardingSetzen(userId, feld, datum) {
    try {
      const { error } = await (await sb()).rpc('onboarding_setzen', { p_user: userId, p_feld: feld, p_datum: datum });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (e) { console.error('[LPR] onboardingSetzen:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Mitgliedsantrag annehmen oder (mit Grund) ablehnen. */
  async function mitgliedsantragEntscheiden(antragId, annehmen, grund) {
    try {
      const { error } = await (await sb()).rpc('mitgliedsantrag_entscheiden',
        { p_antrag: antragId, p_annehmen: !!annehmen, p_grund: grund || null });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (e) { console.error('[LPR] mitgliedsantragEntscheiden:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Onboarding abschliessen = freischalten. Die RPC laesst das nur bei Schritt 6 zu. */
  async function onboardingAbschliessen(userId) {
    try {
      const { error } = await (await sb()).rpc('onboarding_abschliessen', { p_user: userId });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (e) { console.error('[LPR] onboardingAbschliessen:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Einen Mitgliedsantrag fuer den Vorstand lesen (RLS: Vorstand sieht alle). */
  async function getMitgliedsantragVorstand(antragId) {
    try {
      const { data, error } = await (await sb())
        .from('mitgliedsantraege').select('*').eq('id', antragId).single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, antrag: data };
    } catch (e) { console.error('[LPR] getMitgliedsantragVorstand:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Onboarding: Mitgliedsantrag einreichen. Die DB prueft BZR und Doppelantrag. */
  async function mitgliedsantragEinreichen(a) {
    try {
      const { data, error } = await (await sb()).rpc('mitgliedsantrag_einreichen', {
        p_strasse: a.strasse, p_plz: a.plz, p_ort: a.ort, p_geburtsdatum: a.geburtsdatum,
        p_beitrag: a.beitrag, p_intervall: a.intervall });
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data };
    } catch (e) { console.error('[LPR] mitgliedsantragEinreichen:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Onboarding: der eigene juengste Antrag (RLS: nur eigene Zeilen). */
  async function getMeinMitgliedsantrag() {
    const s = getSession();
    if (!s) return { ok: false, error: 'Nicht angemeldet.' };
    try {
      const { data, error } = await (await sb())
        .from('mitgliedsantraege')
        .select('id, strasse, plz, ort, geburtsdatum, beitrag_eur, beitrag_intervall, satzung_fassung, text_fassung, status, eingereicht_am')
        .eq('user_id', s.id)
        .order('eingereicht_am', { ascending: false })
        .limit(1);
      if (error) return { ok: false, error: error.message };
      return { ok: true, antrag: (data && data[0]) || null };
    } catch (e) { console.error('[LPR] getMeinMitgliedsantrag:', e); return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Die eigenen kommenden Termine samt eigener Antwort. */
  async function listMeineTermine() {
    const s = getSession();
    if (!s) return { ok: true, termine: [] };
    try {
      const client = await sb();
      const heute = new Date().toLocaleDateString('sv-SE');
      const { data: termine, error: e1 } = await client
        .from('termine')
        .select('id, titel, datum, uhrzeit, ende_uhrzeit, ort, online_link, beschreibung, status')
        .eq('status', 'eingeladen')
        .gte('datum', heute)
        .order('datum', { ascending: true });
      if (e1) return { ok: false, error: e1.message, termine: [] };
      if (!termine || !termine.length) return { ok: true, termine: [] };

      // Der profile_id-Filter ist KEINE Verzierung: fuer Mitglieder wuerde die
      // Policy reichen, der Vorstand sieht ueber is_board() aber ALLE Zeilen.
      // Ohne Filter stuende bei Eric und Sonja die Antwort irgendeiner
      // fremden Person als ihre eigene — und der Knopf liefe ins Leere.
      const { data: meine, error: e2 } = await client
        .from('termin_eingeladene')
        .select('termin_id, antwort')
        .eq('profile_id', s.id)
        .in('termin_id', termine.map(t => t.id));
      if (e2) return { ok: false, error: e2.message, termine: [] };

      const antwortZu = {};
      (meine || []).forEach(m => { antwortZu[m.termin_id] = m.antwort; });
      // Nur Termine, zu denen man wirklich eingeladen ist: die Policy laesst
      // einen Termin schon dann lesen, wenn eine eigene Zeile existiert —
      // aber ohne Zeile steht hier nichts zu antworten.
      return {
        ok: true,
        termine: termine
          .filter(t => antwortZu[t.id])
          .map(t => Object.assign({}, t, { antwort: antwortZu[t.id] })),
      };
    } catch (e) {
      console.error('[LPR] listMeineTermine:', e);
      return { ok: false, error: 'Netzwerkfehler.', termine: [] };
    }
  }

  // ══ Termine — Dateien und Tagesordnungspunkte ═══════════════════════════
  //
  // Zweite Runde des Termin-Features. Lesen geht wie bei allen anderen
  // Termin-Tabellen ueber RLS; termin_tagesordnung laesst sich ausserdem gar
  // nicht direkt beschreiben — dafuer gibt es termin_top_einreichen (Token)
  // und termin_top_status (Vorstand), beide ueber rpcTermin().

  async function listTerminDateien(terminId) {
    try {
      const { data, error } = await (await sb())
        .from('termin_dateien')
        .select('id, titel, url, sortierung')
        .eq('termin_id', terminId)
        .order('sortierung', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) return { ok: false, error: error.message, dateien: [] };
      return { ok: true, dateien: data || [] };
    } catch (e) {
      console.error('[LPR] listTerminDateien:', e);
      return { ok: false, error: 'Netzwerkfehler.', dateien: [] };
    }
  }

  async function addTerminDatei(terminId, titel, url, sortierung) {
    const s = getSession();
    if (!s || (s.role !== 'admin' && s.role !== 'board')) {
      return { ok: false, error: 'Nur für den Vorstand.' };
    }
    try {
      const { data, error } = await (await sb())
        .from('termin_dateien')
        .insert({ termin_id: terminId, titel, url, sortierung: sortierung || 0 })
        .select('id').single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, id: data.id };
    } catch (e) {
      console.error('[LPR] addTerminDatei:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Entfernt die Zeile UND die Datei im Bucket.
   *
   * Ohne den zweiten Schritt bliebe eine geloeschte Datei unter ihrer Adresse
   * abrufbar — fuer jeden, der den Link schon in einer Mail hat. Genau dafuer
   * drueckt man "Entfernen" aber, wenn man die falsche Datei erwischt hat.
   * Nur der eigene Bucket wird angefasst: eine eingefuegte Fremdadresse
   * gehoert uns nicht und wird nur aus der Liste genommen.
   */
  async function deleteTerminDatei(id) {
    try {
      const client = await sb();
      const { data: zeile } = await client
        .from('termin_dateien').select('url').eq('id', id).maybeSingle();

      const { error } = await client.from('termin_dateien').delete().eq('id', id);
      if (error) return { ok: false, error: error.message };

      const marke = '/termin-dateien/';
      const url = zeile && zeile.url ? String(zeile.url) : '';
      if (url.indexOf(marke) !== -1) {
        const pfad = decodeURIComponent(url.slice(url.indexOf(marke) + marke.length).split('?')[0]);
        // Scheitert das Aufraeumen, ist die Zeile trotzdem weg — das melden
        // wir, statt es zu verschweigen.
        const { error: e2 } = await client.storage.from('termin-dateien').remove([pfad]);
        if (e2) return { ok: true, warnung: 'Aus der Liste entfernt, die Datei liegt aber noch im Speicher: ' + e2.message };
      }
      return { ok: true };
    } catch (e) {
      console.error('[LPR] deleteTerminDatei:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Nur a-z0-9.-_ im Dateinamen — sonst scheitert der Upload an
   * Sonderzeichen (Leerzeichen, Umlaute, Klammern).
   */
  function terminDateiname(name) {
    const teile = String(name || 'datei').split('.');
    const endung = teile.length > 1 ? teile.pop() : '';
    const basis = teile.join('.')
      .toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/[^a-z0-9.\-_]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '') || 'datei';
    const endungRein = endung.toLowerCase().replace(/[^a-z0-9]/g, '');
    return endungRein ? basis + '.' + endungRein : basis;
  }

  /**
   * Oeffentlicher Bucket, mit Absicht: der Link steht in einer Mail an
   * Menschen ohne Portalkonto. Der Zufallsanteil im Pfad verhindert das
   * Erraten — geheim ist dieser Bucket nicht, das steht auch auf der Seite.
   */
  async function uploadTerminDatei(terminId, file) {
    try {
      const zufall = Math.random().toString(36).slice(2, 10);
      const pfad = terminId + '/' + zufall + '-' + terminDateiname(file.name);
      const client = await sb();
      const { error } = await client.storage
        .from('termin-dateien')
        .upload(pfad, file, { contentType: file.type || undefined, upsert: false });
      if (error) return { ok: false, error: 'Datei konnte nicht hochgeladen werden: ' + error.message };
      const { data } = client.storage.from('termin-dateien').getPublicUrl(pfad);
      return { ok: true, url: data.publicUrl, pfad };
    } catch (e) {
      console.error('[LPR] uploadTerminDatei:', e);
      return { ok: false, error: 'Netzwerkfehler beim Hochladen.' };
    }
  }

  const terminPunktEinreichen = (token, titel, beschreibung) =>
    rpcTermin('termin_top_einreichen',
              { p_token: token, p_titel: titel, p_beschreibung: beschreibung || null });

  const setTerminPunktStatus = (id, status) =>
    rpcTermin('termin_top_status', { p_id: id, p_status: status });

  /** Fuer die Vorstandsseite: alle Punkte zu einem Termin. */
  async function listTerminPunkte(terminId) {
    try {
      const { data, error } = await (await sb())
        .from('termin_tagesordnung')
        .select('id, name, titel, beschreibung, status, created_at')
        .eq('termin_id', terminId)
        .order('created_at', { ascending: true });
      if (error) return { ok: false, error: error.message, punkte: [] };
      return { ok: true, punkte: data || [] };
    } catch (e) {
      console.error('[LPR] listTerminPunkte:', e);
      return { ok: false, error: 'Netzwerkfehler.', punkte: [] };
    }
  }

  // ── Versammlungen & Protokolle ─────────────────────────────────────────
  // Die Dateien liegen in der bestehenden Ablage (association_documents +
  // privater Bucket vereinsdokumente). versammlung_dokumente verweist auf die
  // AKTUELLE Fassung. Wer was sehen darf, entscheidet die Datenbank (Migration
  // CQ/CQ2): Mitglieder lesen nur ueber versammlungen_mitglieder(), Dateien nur
  // ueber kurzlebige signierte Adressen, und nur wenn Versammlung UND Dokument
  // freigegeben sind. Neu Hochgeladenes und Ersetztes ist immer Entwurf.

  const VERSAMMLUNG_TYPEN = [
    ['protokoll', 'Protokoll'],
    ['praesentation', 'Präsentation'],
    ['kassenbericht', 'Kassenbericht'],
    ['kassenpruefung', 'Bericht der Kassenprüfung'],
    ['einladung', 'Einladung'],
    ['tagesordnung', 'Tagesordnung'],
    ['sonstiges', 'Sonstiges']
  ];
  const VERSAMMLUNG_MAX_MB = 50;
  const VERSAMMLUNG_LINK_SEKUNDEN = 300;

  function versammlungTypText(typ) {
    const t = VERSAMMLUNG_TYPEN.find(x => x[0] === typ);
    return t ? t[1] : 'Dokument';
  }

  function _istPdf(datei) {
    return !!datei && (datei.type === 'application/pdf' || /\.pdf$/i.test(datei.name || ''));
  }

  // Manche Geraete liefern bei PDFs keinen Dateityp mit; der Bucket nimmt aber
  // nur application/pdf an.
  function _alsPdfDatei(datei) {
    if (datei.type === 'application/pdf') return datei;
    return new File([datei], datei.name || 'dokument.pdf', { type: 'application/pdf' });
  }

  async function versammlungenMitglieder() {
    try {
      const { data, error } = await (await sb()).rpc('versammlungen_mitglieder');
      if (error) {
        if (error.code === '42501') return { ok: false, keinZugang: true, error: 'Dieser Bereich ist für Vereinsmitglieder.' };
        return { ok: false, error: error.message };
      }
      return { ok: true, versammlungen: Array.isArray(data) ? data : [] };
    } catch(e) {
      console.error('[LPR] versammlungenMitglieder:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /** Signierte Adresse, 5 Minuten gueltig. Mit dateiname = als Download. */
  async function versammlungDateiAdresse(pfad, dateiname) {
    try {
      const opt = dateiname ? { download: dateiname } : undefined;
      const { data, error } = await (await sb()).storage.from(DOK_BUCKET)
        .createSignedUrl(pfad, VERSAMMLUNG_LINK_SEKUNDEN, opt);
      if (error || !data) return { ok: false, error: 'Die Datei kann gerade nicht geöffnet werden.' };
      return { ok: true, url: data.signedUrl };
    } catch(e) {
      console.error('[LPR] versammlungDateiAdresse:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function versammlungenAdmin() {
    try {
      const { data, error } = await (await sb())
        .from('versammlungen')
        .select('*, dokumente:versammlung_dokumente(*, dokument:association_documents(id, title, storage_path, version, created_at))')
        .order('datum', { ascending: false });
      if (error) return { ok: false, error: error.message, versammlungen: [] };
      (data || []).forEach(v => (v.dokumente || []).sort((a, b) =>
        (a.sortierung - b.sortierung) || String(a.hochgeladen_am).localeCompare(String(b.hochgeladen_am))));
      return { ok: true, versammlungen: data || [] };
    } catch(e) {
      console.error('[LPR] versammlungenAdmin:', e);
      return { ok: false, error: 'Netzwerkfehler.', versammlungen: [] };
    }
  }

  async function versammlungSpeichern({ id, datum, titel, art, ort, termin_id } = {}) {
    if (!datum) return { ok: false, error: 'Bitte ein Datum angeben.' };
    if (String(titel || '').trim().length < 3) return { ok: false, error: 'Bitte einen Titel angeben.' };
    const zeile = {
      datum, titel: String(titel).trim(), art: art === 'ausserordentlich' ? 'ausserordentlich' : 'ordentlich',
      ort: String(ort || '').trim() || null, termin_id: termin_id || null
    };
    try {
      const client = await sb();
      const q = id
        ? client.from('versammlungen').update(zeile).eq('id', id).select().single()
        : client.from('versammlungen').insert(zeile).select().single();
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message };
      return { ok: true, versammlung: data };
    } catch(e) {
      console.error('[LPR] versammlungSpeichern:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  async function versammlungStatusSetzen(id, status) {
    try {
      const { data, error } = await (await sb()).from('versammlungen')
        .update({ status }).eq('id', id).select('id, status');
      if (error) return { ok: false, error: error.message };
      if (!data || !data.length) return { ok: false, error: 'Nicht gespeichert (keine Berechtigung?).' };
      return { ok: true };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function versammlungLoeschen(id) {
    try {
      const { data, error } = await (await sb()).from('versammlungen').delete().eq('id', id).select('id');
      if (error) {
        if (/foreign key|violates/i.test(error.message)) return { ok: false, error: 'Erst alle Dokumente entfernen.' };
        return { ok: false, error: error.message };
      }
      if (!data || !data.length) return { ok: false, error: 'Nicht gelöscht.' };
      return { ok: true };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  function _archivTitel(versammlung, typ) {
    return versammlungTypText(typ) + ' – ' + versammlung.titel + ' (' +
      String(versammlung.datum).split('-').reverse().join('.') + ')';
  }

  /** PDF in die Ablage legen und der Versammlung zuordnen (als Entwurf). */
  async function versammlungDokumentHochladen({ versammlung, datei, typ, statushinweis, sortierung } = {}) {
    if (!versammlung) return { ok: false, error: 'Keine Versammlung gewählt.' };
    if (!datei) return { ok: false, error: 'Bitte eine PDF-Datei wählen.' };
    if (!_istPdf(datei)) return { ok: false, error: 'Bitte nur PDF-Dateien hochladen.' };
    const t = VERSAMMLUNG_TYPEN.find(x => x[0] === typ) ? typ : 'sonstiges';
    const r = await foerderDokumentSpeichern({
      datei: _alsPdfDatei(datei),
      category: t === 'protokoll' ? 'protokoll_mv' : 'versammlung',
      title: _archivTitel(versammlung, t),
      document_date: versammlung.datum,
      maxMb: VERSAMMLUNG_MAX_MB
    });
    if (!r.ok) return r;
    try {
      const client = await sb();
      const { data, error } = await client.from('versammlung_dokumente').insert({
        versammlung_id: versammlung.id,
        dokument_id: r.dokument.id,
        typ: t,
        statushinweis: String(statushinweis || '').trim() || null,
        sortierung: Number.isFinite(+sortierung) ? +sortierung : 100
      }).select().single();
      if (error) {
        // Sonst bliebe die Datei als Waise in der Ablage.
        await client.from('association_documents').delete().eq('id', r.dokument.id);
        if (r.dokument.storage_path) await client.storage.from(DOK_BUCKET).remove([r.dokument.storage_path]);
        return { ok: false, error: error.message };
      }
      return { ok: true, eintrag: data };
    } catch(e) {
      console.error('[LPR] versammlungDokumentHochladen:', e);
      return { ok: false, error: 'Netzwerkfehler.' };
    }
  }

  /**
   * Neue Datei an die Stelle der alten: die Ablage bekommt eine neue Fassung
   * (die alte bleibt fuer den Vorstand im Archiv), der Eintrag zeigt auf die
   * neue und ist danach wieder Entwurf.
   */
  async function versammlungDokumentErsetzen(eintrag, versammlung, datei) {
    if (!datei) return { ok: false, error: 'Bitte eine PDF-Datei wählen.' };
    if (!_istPdf(datei)) return { ok: false, error: 'Bitte nur PDF-Dateien hochladen.' };
    const r = await foerderDokumentSpeichern({
      datei: _alsPdfDatei(datei),
      category: eintrag.typ === 'protokoll' ? 'protokoll_mv' : 'versammlung',
      title: _archivTitel(versammlung, eintrag.typ),
      document_date: versammlung.datum,
      ersetzt: eintrag.dokument_id,
      maxMb: VERSAMMLUNG_MAX_MB
    });
    if (!r.ok) return r;
    try {
      const { data, error } = await (await sb()).from('versammlung_dokumente')
        .update({ dokument_id: r.dokument.id }).eq('id', eintrag.id).select('id, status');
      if (error) return { ok: false, error: 'Neue Fassung liegt in der Ablage, aber die Zuordnung schlug fehl: ' + error.message };
      if (!data || !data.length) return { ok: false, error: 'Zuordnung nicht gespeichert.' };
      return { ok: true, warnung: r.warnung };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  async function versammlungDokumentAendern(id, felder) {
    const erlaubt = {};
    ['typ', 'statushinweis', 'sortierung', 'status'].forEach(k => {
      if (felder && Object.prototype.hasOwnProperty.call(felder, k)) erlaubt[k] = felder[k];
    });
    if ('statushinweis' in erlaubt) erlaubt.statushinweis = String(erlaubt.statushinweis || '').trim() || null;
    try {
      const { data, error } = await (await sb()).from('versammlung_dokumente')
        .update(erlaubt).eq('id', id).select('id');
      if (error) return { ok: false, error: error.message };
      if (!data || !data.length) return { ok: false, error: 'Nicht gespeichert (keine Berechtigung?).' };
      return { ok: true };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  /** Nur fuer Entwuerfe, die nie freigegeben waren (prueft auch die Datenbank). */
  async function versammlungDokumentEntfernen(eintrag) {
    try {
      const client = await sb();
      const { data, error } = await client.from('versammlung_dokumente').delete().eq('id', eintrag.id).select('id');
      if (error) return { ok: false, error: error.message };
      if (!data || !data.length) return { ok: false, error: 'Nicht entfernt.' };
      // Der Eintrag war nie freigegeben (die Datenbank laesst sonst kein
      // Loeschen zu) — also auch keine seiner Fassungen. Die ganze Kette aus
      // der Ablage nehmen, damit keine falsche Datei im Archiv liegen bleibt.
      // Erst die Kette einsammeln, dann loeschen: beim Loeschen setzt die
      // Datenbank replaced_by der Vorgaenger auf NULL, danach waere sie weg.
      const d = eintrag.dokument;
      if (d && d.id) {
        const kette = [{ id: d.id, storage_path: d.storage_path }];
        for (let i = 0; i < kette.length && i < 50; i++) {
          const vor = await client.from('association_documents')
            .select('id, storage_path').eq('replaced_by', kette[i].id);
          if (vor.error) break;
          (vor.data || []).forEach(x => kette.push(x));
        }
        // Vom neuesten zum aeltesten. Haengt eine Fassung woanders (z. B. an
        // einem Foerderantrag), scheitert ihr Loeschen still und sie bleibt.
        for (const f of kette) {
          const del = await client.from('association_documents').delete().eq('id', f.id).select('id');
          if (!del.error && del.data && del.data.length && f.storage_path) {
            await client.storage.from(DOK_BUCKET).remove([f.storage_path]);
          }
        }
      }
      return { ok: true };
    } catch(e) { return { ok: false, error: 'Netzwerkfehler.' }; }
  }

  global.LPR = {
    // Der fertig eingerichtete Supabase-Client. Seiten, die selbst an der
    // Auth-Schicht arbeiten (passwort-neu.html), brauchen ihn direkt —
    // window.LPRSupabase ist erst nach dem ersten Aufruf gesetzt.
    supabase: sb,
    // Freibetrag § 3 Nr. 26 EStG (zentral, statt mehrfach hartkodiert)
    PAUSCHALE_LIMIT, PAUSCHALE_WARN,
    KEYS, load, save, del,
    escape, formatEUR, dateKey, keyToDate, formatDateRange,
    getSession, setSession, clearSession, refreshSessionCache,
    logout,
    getUser,
    getMyProfile, updateMyIban,
    // Präferenzen — Self-Service
    listClinics, getMyPreferences, updateMySoftPreferences, setClinicPreference,
    listAllClinics, clinicIdVorschlag, saveClinic, setClinicActive, clinicUsage, deleteClinic,
    setClinicNotifySettings, setClinicControlling, getBookingNotifications,
    setBookingNoShow, clearBookingNoShow,
    getKpiAmpeln, getKpiPersonen, getBoardMeldungen, setDienstsperre, getAppSettings, setAppSetting,
    listVereinsTermine, saveTermin, listTerminEingeladene, terminEingeladeneErzeugen,
    terminEingeladenenHinzufuegen, terminMitgliederHinzufuegen, terminEinladungVerschicken, terminProbeVerschicken,
    terminAenderungVerschicken, terminAbsagen, setTerminAntwortAdmin, setTerminTeilnahme,
    listTerminNachrichten, terminNachrichtVerschicken, terminNachrichtProtokoll,
    terminAnsehen, terminAntworten, setMeinTerminAntwort, listMeineTermine,
    getMeinOnboarding, mitgliedsantragEinreichen, getMeinMitgliedsantrag,
    getBewerbungstag, bewerbungstagBuchen, bewerbungstagAbsagen, getBewerbungstagUebersicht,
    bewerbungstagEintragen, bewerbungstagAbsagenVorstand, bewerbungstagSperren, bewerbungstagEntsperren,
    getOnboardingUebersicht, onboardingSetzen, mitgliedsantragEntscheiden, onboardingAbschliessen,
    getMitgliedsantragVorstand,
    listTerminDateien, addTerminDatei, deleteTerminDatei, uploadTerminDatei,
    // Versammlungen & Protokolle
    VERSAMMLUNG_TYPEN, VERSAMMLUNG_MAX_MB, versammlungTypText,
    versammlungenMitglieder, versammlungDateiAdresse,
    versammlungenAdmin, versammlungSpeichern, versammlungStatusSetzen, versammlungLoeschen,
    versammlungDokumentHochladen, versammlungDokumentErsetzen, versammlungDokumentAendern,
    versammlungDokumentEntfernen,
    terminPunktEinreichen, setTerminPunktStatus, listTerminPunkte,
    interessentUebernehmen, interessentEinladen, getEhrenamtQuellen, meinEinladungslink,
    // Präferenzen — Vorstand
    setUserHardPreferences, getUserPreferences, setUserSoftPreferences, setUserClinicPreference, setUserTarif, setUserIban,
    setUserMasern, getMyMasern, MASERN_STATUS, MASERN_TEXT,
    register, loginWithPassword, pruefeUndSetzeSession, requireRole,
    requestPasswordReset, setNewPassword, requestMagicLink, hatPasswort, setzePasswort,
    listUsersByStatus, approveUser, rejectUser, zurueckInsOnboarding, deleteRegistration,
    listKunden, saveKunde, setKundeAktiv, createTermin, finishTermin,
    kundeFamilienlinkNeu, kundeFamilienlinkSperren, familieZugang, familiePasswortSetzen,
    listTermine, cancelTermin,
    getMyCompliance, getComplianceForUser, setComplianceStatus, isComplianceComplete,
    // Block C
    getRates, getRate,
    // Block D: Rechnungsstellung
    VEREIN, BILLING_DEFAULT_SHIFT_CENTS,
    centsToEUR, eurToCents, qtyToNumber, itemAmountCents, invoiceSubtotalCents, invoiceIsOverdue, invoiceIsCredit, invoiceIsOpen,
    listRecipients, saveRecipient, setRecipientActive, sammelrechnungDienste, sammelrechnungAnlegen,
    listInvoices, getInvoice, createInvoice, updateInvoiceDraft, reopenInvoice, saveInvoiceItems,
    deleteInvoiceDraft, issueInvoice, cancelInvoice, markInvoicePaid, getInvoiceRef,
    // Kassenbuch
    kassenbuchListe, kassenbuchBekannteAbdruecke, kassenbuchImport,
    kassenbuchVorgaenge, kassenbuchZuordnen, kassenbuchBeitragZuordnen, ustUmsatz,
    mitgliederListe, mitgliedUnterlagenSpeichern,
    kassenbuchStaende, kassenbuchStandSetzen, kassenbuchStandLoeschen,
    // Kassenpruefung
    pruefRecht, pruefungDaten,
    listItemTemplates, saveItemTemplate, hatBriefFelder, deleteItemTemplate,
    listTrips, getTrip, getTripSignups, getMySignup, signupForTrip, cancelSignup,
    // Besetzungsregel — geteilt von admin-reisen.html und admin-jahreskalender.html
    enumTripDays, formatTripDay, signupEffectiveDays, signupEffectiveHalf,
    signupCoversHalf, tripDayGaps, tripCoverage,
    getMySignupDays, setMySignupDays, setSignupDaysAdmin, listVolunteersAdmin, addSignupAdmin, removeSignupAdmin,
    // Vorstand: Reise-Verwaltung
    listAllTripsAdmin, createTrip, updateTrip, deleteTrip,
    getAllTripSignupsAdmin, getPauschaleOverviewAdmin,
    getMyAvailability, setAvailability, removeAvailability,
    getMySignups, getMyBookings,
    getMyClaims, claimTotals, calculatePay,
    submitTripClaim, submitSitzClaim,
    // Sitzwachen-Einsatzdoku
    getEinsatzKontext, meineAbloesung, einsatzStarten, einsatzEreignis, getEinsatzEreignisse,
    getEinsatzInfoFuerBuchungen, KEINE_UNTERSCHRIFT_LABEL, TAETIGKEIT_LABEL,
    einsatzStornieren, einsatzReaktivieren, einsatzNacherfassen,
    uploadUnterschrift, einsatzAbschliessen, einsatzNettoMinuten,
    getZeitnachweis, einsatzVorstandBestaetigen, unterschriftUrls,
    // Rechnungsversand mit Zeitnachweis (rv1)
    getZeitnachweisStatus, rechnungNachweisHochladen, rechnungDateiUrl, rechnungVersenden,
    rechnungPdfsSichern, listRechnungAblage, rechnungenOhneAblage,
    listRechnungVersand, rechnungErneutSenden, ladeHtml2pdf,
    einsatzPufferLesen, einsatzPufferSchreiben, einsatzPufferLeeren,
    // Klinik-Self-Service (Etappe 1)
    getMyClinic, submitMyClinic,
    // Controlling-Auswertung fuer das Krankenhaus (nur Summen, keine Buchungen)
    getSitzwachenAuswertung,
    listClinicsByStatus, approveClinic, rejectClinic,
    // Klinik-Anmeldung (Etappe 5)
    submitClinicApplication, listClinicApplications,
    approveClinicApplication, rejectClinicApplication,
    // Klinik-Buchungen (Etappe 2)
    listAvailableShifts, bookShift, listBookableSlots, bookShiftFair,
    getMyClinicBookings, cancelClinicBooking, cancelMyClinicBooking,
    confirmMyBooking,
    // Ungedeckter Bedarf — die Klinik meldet, der Vorstand wertet aus
    meldeFehlbedarf, getBoardFehlbedarf,
    setUnterwegs,
    anreiseStatus,
    pushMoeglich,
    pushStatus,
    pushAnmelden,
    pushAbmelden,
    pushBlockRendern,
    pushErneuerungBeobachten,
    pushAboAbgleichen,
    // AP2 — Vorstand: Sitzwachen-Abschluss/Auszahlung
    boardKlinikKonten, boardEhrenamtlicheMitBzr, boardBuchungNachtragen,
    boardBuchungAngaben, klinikStationPflicht,
    adminListBookings, adminListClaims, adminSetBookingStatus, adminSetClaimStatus, adminSetSitzRate,
    resendClaimMail, getClaimBeleg, adminClaimsFuerBuchungen, adminAuslagenFuerAnmeldungen,
    // Auslagenersatz (§ 3 Nr. 50 EStG) — Erfassung durch den Vorstand
    adminCreateAuslageClaim,
    // Vereinsauslagen ohne Reise-Anmeldung und Belege dazu
    adminCreateVereinsAuslage, adminMitgliederFuerAuslage, pruefeBelegDatei,
    steuerFreibetraege, belegFreigaben, steuerFreigabe,
    vertragVorortWerte, vertragVorortReservieren, vertragVorortVerwerfen, vertragVorortStand, vertragVorortFunktion,
    vertragVorortKonditionen, vertragVorortKonditionenFreigeben, vertragVorortOffen, vertragVorortAngenommen,
    adminCreateTaetigkeitClaim, taetigkeitBelegDaten,
    boardAntragReiseZuordnen, boardVorauszahlungErfassen,
    meineAuslageEinreichen, meinenAuslageEntwurfEinreichen,
    uploadAuslageBelege, listAuslageBelege, zaehleAuslageBelege, auslageBelegUrl, deleteAuslageBeleg,
    // Fördermittel-Cockpit
    playbookKapitel, adminSeiten, marketingStatusListe, marketingStatusSetzen,
    foerderListProgramme, foerderListAufgaben, foerderListNotizen,
    boardFehlbedarfNachtragen, boardOffeneDiensteAnlegen, boardOffeneKundendiensteAnlegen, boardOffeneDienste,
    boardOffenerDienstStatus, boardOffenerDienstLoeschen, boardOffenenDienstBesetzen, boardBuchungTauschen,
    boardBuchungZeit, dienstZeit, dienstStunden, dienstSchicht,
    foerderArbeitsplan, foerderDokumentKategorien, foerderDokumente, foerderAntraege,
    foerderDokumentSpeichern, foerderDokumentOeffnen, foerderProjekte, foerderProjektSpeichern,
    foerderAntrag, foerderAntragSpeichern, foerderAntragFreigabe, foerderAntragLoeschen, foerderPositionenErsetzen, foerderAnlagenErsetzen,
    foerderCreateAufgabe, foerderUpdateAufgabe, foerderCreateNotiz, foerderNamen,
    // Cockpit — Assistenz der Geschäftsführung (Etappe A: lesend)
    cockpitPunkte, cockpitListVorgaenge, cockpitListAufgaben, cockpitVerlauf,
    cockpitKennzahlen,
    cockpitCreateVorgang, cockpitUpdateVorgang, cockpitCreateAufgabe, cockpitUpdateAufgabe,
    cockpitSetAufgabeStatus, cockpitNachgefasst, cockpitCreateNotiz, cockpitZustaendige,
    // UI
    setTextSize, toggleContrast, toggleLS,
    showToast,
    roleTarget
  };
  global.setTextSize = setTextSize;
  global.toggleContrast = toggleContrast;
  global.toggleLS = toggleLS;

  // Beim Laden: bestehende Session → Hint-Cookie auch dann auffrischen,
  // wenn der User schon vor dem Cookie-Feature eingeloggt war.
  try {
    const _existing = getSession();
    if (_existing && _existing.role) setHintCookie(_existing.role, _existing.name);
  } catch(e) {}

})(window);
