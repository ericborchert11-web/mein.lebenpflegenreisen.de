/**
 * LPR Layout — fügt A11y-Bar, Header und Footer dynamisch in jede Seite ein.
 * Braucht LPR (aus app.js).
 */
(function() {
  'use strict';

  function escapeHtml(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }

  function renderA11y() {
    const bar = document.createElement('div');
    bar.className = 'a11y-bar';
    bar.setAttribute('role','region');
    bar.setAttribute('aria-label','Barrierefreiheit');
    bar.innerHTML = `
      <div class="a11y-right">
        <div class="a11y-group">
          <span class="a11y-label">Text:</span>
          <button class="a11y-btn" data-size="" aria-pressed="true" onclick="LPR.setTextSize('')" aria-label="Normal">A</button>
          <button class="a11y-btn" data-size="l" aria-pressed="false" onclick="LPR.setTextSize('l')" aria-label="Groß">A+</button>
          <button class="a11y-btn" data-size="xl" aria-pressed="false" onclick="LPR.setTextSize('xl')" aria-label="Sehr groß">A++</button>
        </div>
        <div class="a11y-group">
          <button class="a11y-btn" id="btn-contrast" aria-pressed="false" onclick="LPR.toggleContrast()">◐ Kontrast</button>
          <button class="a11y-btn" id="btn-ls" aria-pressed="false" onclick="LPR.toggleLS()">✎ Leichte Sprache</button>
        </div>
      </div>
    `;
    document.body.prepend(bar);
    try {
      const size = localStorage.getItem('lpr-text-size') || '';
      document.querySelectorAll('.a11y-btn[data-size]').forEach(b =>
        b.setAttribute('aria-pressed', b.dataset.size === size ? 'true' : 'false'));
      if (localStorage.getItem('lpr-contrast') === '1')
        document.getElementById('btn-contrast')?.setAttribute('aria-pressed','true');
      if (localStorage.getItem('lpr-ls') === '1')
        document.getElementById('btn-ls')?.setAttribute('aria-pressed','true');
    } catch(e) {}
  }

  function renderHeader(currentPage) {
    const session = LPR.getSession ? LPR.getSession() : null;
    const c = (p) => currentPage === p ? 'current' : '';

    // Logo-Ziel: Eingeloggte → ihr Hub, sonst Startseite
    const logoHref = session
      ? (LPR.roleTarget ? LPR.roleTarget(session.role) : 'mein-bereich.html')
      : 'index.html';

    // Untertitel je nach Kontext
    const subTitle = session
      ? (session.role === 'klinik' ? 'Klinik-Portal' :
         session.role === 'admin'  ? 'Admin-Bereich' :
                                     'Mein Bereich')
      : 'e.V. · Berlin';

    // ── Navigation ────────────────────────────────────────────────────────
    //
    // Der Vorstandsbereich hatte zwoelf Punkte in einer Zeile — auf dem Desktop
    // eine Aufzaehlung, auf dem Handy eine Liste zum Scrollen. Gruppiert sind es
    // vier. Die Schnittlinie ist nicht Taxonomie, sondern WOZU man die Seite
    // oeffnet: Menschen betreut man, Einsaetze plant man, Geld rechnet man ab.
    //
    // Geklappt wird mit <details>/<summary>, nicht mit einem eigenen Bauteil:
    // Tastaturbedienung, Vorlesbarkeit und Auf/Zu bringt das Element mit. Bei
    // einem Portal mit eigener Barrierefreiheits-Seite ist ein handgeschnitztes
    // Dropdown die schlechtere Wahl.

    /** Ein Menuepunkt. */
    const punkt = (href, seite, text, extra) =>
      `<li><a href="${href}" class="${c(seite)}">${text}${extra || ''}</a></li>`;

    /**
     * Eine Gruppe. Sie steht offen, wenn die aktuelle Seite darin liegt — sonst
     * muesste man sich beim Navigieren jedes Mal neu durchklicken.
     */
    const gruppe = (titel, seiten, eintraege, zusatz) => {
      const offen = seiten.indexOf(currentPage) !== -1 ? ' open' : '';
      // name= macht die Gruppen gegenseitig ausschliessend: Beim Oeffnen der
      // einen schliesst der Browser die andere. Ohne das staenden zwei
      // Klappmenues nebeneinander offen und ueberlappten sich.
      // Aeltere Browser ignorieren das Attribut — dann sind eben mehrere offen,
      // kaputt ist nichts.
      return `<li class="nav-gruppe"><details name="hauptnav"${offen}>
        <summary>${titel}${zusatz || ''}</summary>
        <ul class="nav-unter">${eintraege}</ul>
      </details></li>`;
    };

    const abmelden = `<li><a href="#" onclick="LPR.logout().then(function(){ location.href='index.html'; }); return false;" style="color:var(--warn);">Abmelden</a></li>`;

    let navItems = '';
    if (session) {
      if (session.role === 'ehrenamt' && session.status === 'pending') {
        // Noch nicht freigegeben (Onboarding): nur der eigene Weg.
        navItems =
          punkt('onboarding.html', 'onboarding', 'Mein Weg') +
          punkt('profil.html', 'profil', 'Profil') +
          punkt('anleitungen.html', 'anleitungen', 'Anleitungen') +
          abmelden;

      } else if (session.role === 'ehrenamt') {
        // Schulung und Praeferenzen hingen bisher nur an Kacheln auf
        // mein-bereich. Wer die Kachel einmal weggescrollt hatte, fand sie
        // nicht wieder — dabei ist die Schulung eine der drei Saeulen, mit
        // denen die Portal-Startseite wirbt.
        //
        // Die Anleitungen stehen aus demselben Grund hier: Wer eine Anleitung
        // sucht, sucht sie meistens von einer anderen Seite aus — mitten im
        // Dienst oder beim Einreichen der Unterlagen. Ein Menuepunkt ist der
        // einzige Weg, der von ueberall aus gilt. Die Verweise an den Stellen,
        // wo die Frage entsteht, ersetzt er nicht; er faengt nur die auf, die
        // sich spaeter daran erinnern.
        navItems =
          punkt('mein-bereich.html', 'mein-bereich', 'Mein Bereich') +
          punkt('sitzwachen.html', 'sitzwachen', 'Sitzwachen') +
          punkt('schichtplaner.html', 'schichtplaner', 'Reisen') +
          punkt('abrechnung.html', 'abrechnung', 'Abrechnung') +
          // Eigener Punkt, nicht unter "Mein Konto": Die Unterlagen der
          // Versammlungen gehoeren dem Verein, nicht dem eigenen Konto. Wer
          // nicht Mitglied ist, bekommt auf der Seite einen Hinweis — die
          // Pruefung selbst steckt in der Datenbank.
          punkt('versammlungen.html', 'versammlungen', 'Versammlungen &amp; Protokolle') +
          gruppe('Mein Konto',
            ['compliance', 'schulung', 'praeferenzen', 'anleitungen', 'profil'],
            punkt('mein-compliance.html', 'compliance', 'Unterlagen') +
            punkt('schulung.html', 'schulung', 'Schulung') +
            punkt('meine-praeferenzen.html', 'praeferenzen', 'Präferenzen') +
            punkt('anleitungen.html', 'anleitungen', 'Anleitungen') +
            punkt('profil.html', 'profil', 'Profil')) +
          abmelden;

      } else if (session.role === 'klinik') {
        // Vier Punkte, bei einem Controlling-Konto fuenf — hier gibt es
        // nichts zu gruppieren.
        //
        // "Auswertung" steht von Anfang an im Menue, aber verborgen: ob das
        // Konto den Controlling-Zugang traegt, steht in clinic_details und
        // ist hier noch nicht bekannt. zeigeAuswertungPunkt() blendet ihn
        // nach der Abfrage ein. Das Menue auf diese Abfrage warten zu lassen
        // waere der schlechtere Tausch — alle Klinik-Konten haetten die
        // Verzoegerung, die wenigsten den Nutzen.
        const auswertung =
          `<li id="nav-auswertung" hidden><a href="klinik-auswertung.html" class="${c('klinik-auswertung')}">Auswertung</a></li>`;
        navItems =
          punkt('kliniken.html', 'kliniken', 'Klinik-Portal') +
          punkt('klinik-buchen.html', 'klinik-buchen', 'Sitzwache buchen') +
          punkt('klinik-buchungen.html', 'klinik-buchungen', 'Meine Buchungen') +
          auswertung +
          punkt('profil.html', 'profil', 'Profil') +
          abmelden;

      } else if (session.role === 'admin') {
        // Die Zahl offener Interessenten sitzt auf der GRUPPE, nicht auf dem
        // Eintrag: eingeklappt waere sie unsichtbar, und dann koennte man sie
        // sich sparen. Sie ist das eine Signal in diesem Menue, das sagt
        // "hier wartet jemand auf dich". Seit dem Onboarding zaehlen dort auch
        // die Bewerbenden mit, bei denen der Verein am Zug ist (zeigeMenschenZahl).
        const zahl = `<span id="nav-interesse-zahl" class="nav-badge" hidden></span>`;
        navItems =
          // Das Cockpit steht VOR den Gruppen und in keiner: es ist die
          // Startseite des Vorstands und nicht eine vierte Sparte neben
          // Menschen, Einsaetzen und Finanzen. Es zeigt aus allen dreien.
          punkt('admin-cockpit.html', 'cockpit', 'Cockpit') +
          // Das Playbook steht wie das Cockpit ausserhalb der Gruppen: es ist
          // Nachschlagewerk fuer alle drei Sparten, nicht Teil einer davon.
          punkt('admin-playbook.html', 'playbook', 'Playbook') +
          // Marketing steht daneben: Uebersicht ueber alle Kanaele, Budget, Plan.
          punkt('admin-marketing.html', 'marketing', 'Marketing') +
          gruppe('Menschen',
            ['admin', 'mitglieder', 'ehrenamt-interesse', 'onboarding-admin', 'termine-admin', 'versammlungen-admin'],
            punkt('admin-mitwirkende.html', 'admin', 'Mitwirkende') +
            punkt('admin-mitglieder.html', 'mitglieder', 'Mitglieder') +
            punkt('admin-ehrenamt-interesse.html', 'ehrenamt-interesse', 'Interessenten') +
            // Zahl am Eintrag: wie viele Bewerbende gerade auf den Verein warten.
            punkt('admin-onboarding.html', 'onboarding-admin', 'Onboarding',
                  ' <span id="nav-onboarding-zahl" class="nav-badge" hidden></span>') +
            punkt('admin-termine.html', 'termine-admin', 'Termine') +
            punkt('admin-versammlungen.html', 'versammlungen-admin', 'Versammlungen'),
            zahl) +
          gruppe('Einsätze',
            ['sitzwachen-admin', 'meldungen', 'kunden', 'kliniken-admin', 'reisen-admin', 'jahreskalender'],
            punkt('admin-sitzwachen.html', 'sitzwachen-admin', 'Sitzwachen') +
            punkt('admin-meldungen.html', 'meldungen', 'Meldungen') +
            punkt('admin-kunden.html', 'kunden', 'Kunden') +
            punkt('admin-kliniken.html', 'kliniken-admin', 'Kliniken') +
            punkt('admin-reisen.html', 'reisen-admin', 'Reisen') +
            punkt('admin-jahreskalender.html', 'jahreskalender', 'Jahreskalender')) +
          gruppe('Finanzen',
            ['auszahlungen-admin', 'pauschalen-admin', 'rechnungen-admin', 'vertrag-vorort', 'kassenbuch', 'pruefung', 'kalkulation', 'foerdermittel'],
            punkt('admin-auszahlungen.html', 'auszahlungen-admin', 'Auszahlungen') +
            punkt('admin-pauschalen.html', 'pauschalen-admin', 'Pauschalen') +
            punkt('admin-rechnungen.html', 'rechnungen-admin', 'Rechnungen') +
            punkt('admin-vertrag-vorort.html', 'vertrag-vorort', 'Vertrag vor Ort') +
            punkt('admin-kassenbuch.html', 'kassenbuch', 'Kassenbuch') +
            punkt('pruefung.html', 'pruefung', 'Kassenprüfung') +
            punkt('kalkulation.html', 'kalkulation', 'Kalkulation') +
            punkt('admin-foerdermittel.html', 'foerdermittel', 'Fördermittel')) +
          abmelden;
      }
    } else {
      navItems = `
        <li><a href="https://lebenpflegenreisen.de" target="_blank" rel="noopener" style="opacity:.8;">Zur Website ↗</a></li>
        <li><a href="login.html" class="btn btn-primary" style="padding:8px 18px;">Einloggen</a></li>
      `;
    }

    const header = document.createElement('header');
    header.className = 'site';
    header.innerHTML = `
      <div class="wrap header-row">
        <a href="${logoHref}" class="brand" aria-label="Zum Hauptbereich">
          <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">
            <g fill="none" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="10,10 24,24 10,38" stroke="#C8F135" stroke-width="4.5"/>
              <polyline points="22,10 36,24 22,38" stroke="#C8F135" stroke-width="4.5" opacity="0.42"/>
            </g>
          </svg>
          <div>
            <div class="brand-name">Leben <em>Pflegen</em> Reisen</div>
            <div class="brand-sub">${escapeHtml(subTitle)}</div>
          </div>
        </a>
        <nav aria-label="Hauptnavigation">
          <button class="menu-btn" onclick="document.querySelector('header.site nav ul').classList.toggle('open')" aria-label="Menü">☰</button>
          <ul>${navItems}</ul>
        </nav>
      </div>
    `;
    const anchor = document.querySelector('.a11y-bar');
    if (anchor) anchor.insertAdjacentElement('afterend', header);
    else document.body.insertBefore(header, document.body.firstChild);
    header.querySelectorAll('nav ul a').forEach(a => {
      a.addEventListener('click', () => header.querySelector('nav ul').classList.remove('open'));
    });

    // Das Pruefrecht der Kassenpruefung ist KEINE Rolle, sondern ein Zusatzrecht
    // am Profil — es steht deshalb nicht in der Session, sondern wird bei der
    // Datenbank erfragt. Der Menuepunkt kommt daher nachtraeglich dazu, sobald
    // die Antwort da ist. Beim Vorstand steht er ohnehin schon in den Finanzen.
    if (session && session.role !== 'admin' && LPR && typeof LPR.pruefRecht === 'function') {
      LPR.pruefRecht().then(darf => {
        if (!darf) return;
        const liste = header.querySelector('nav ul');
        if (!liste || liste.querySelector('a[href="pruefung.html"]')) return;
        const li = document.createElement('li');
        li.innerHTML = '<a href="pruefung.html"' +
          (currentPage === 'pruefung' ? ' aria-current="page"' : '') + '>Kassenprüfung</a>';
        // Vor "Abmelden" einhaengen; der Punkt ist am logout-Aufruf erkennbar.
        const abmeldenPunkt = liste.querySelector('a[onclick*="logout"]');
        liste.insertBefore(li, abmeldenPunkt ? abmeldenPunkt.closest('li') : null);
        li.querySelector('a').addEventListener('click', () => liste.classList.remove('open'));
      }).catch(() => {});
    }

    // Eine offene Gruppe legt sich ueber die Seite. Sie muss sich schliessen
    // lassen, ohne den Menuepunkt noch einmal zu treffen — sonst verdeckt sie
    // genau das, was man lesen will.
    const gruppenZu = () => header.querySelectorAll('.nav-gruppe > details[open]')
      .forEach(d => { d.open = false; });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.nav-gruppe')) gruppenZu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') gruppenZu();
    });
  }

  function renderFooter() {
    const session = LPR.getSession ? LPR.getSession() : null;
    const footer = document.createElement('footer');
    footer.className = 'site';
    footer.innerHTML = `
      <div class="wrap">
        <div class="footer-grid">
          <div class="footer-col">
            <div style="display:flex; align-items:center; gap:12px; margin-bottom:14px;">
              <svg viewBox="0 0 48 48" width="36" height="36" aria-hidden="true">
                <g fill="none" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="10,10 24,24 10,38" stroke="#C8F135" stroke-width="4.5"/>
                  <polyline points="22,10 36,24 22,38" stroke="#C8F135" stroke-width="4.5" opacity="0.42"/>
                </g>
              </svg>
              <div>
                <div style="font-family:'Bricolage Grotesque',sans-serif; font-weight:800; font-size:17px; color:#fff;">Leben Pflegen Reisen</div>
                <div style="font-size:11px; opacity:.65; letter-spacing:.12em; text-transform:uppercase; margin-top:2px;">e.V. · Berlin</div>
              </div>
            </div>
            <p style="font-size:14px; line-height:1.6;">Gemeinnütziger Verein für Reisebegleitung, Sitzwachen und soziale Teilhabe in Berlin.</p>
          </div>
          <div class="footer-col">
            <h4>Hauptwebsite</h4>
            <ul>
              <li><a href="https://lebenpflegenreisen.de" target="_blank" rel="noopener">Startseite ↗</a></li>
              <li><a href="https://lebenpflegenreisen.de/reisen" target="_blank" rel="noopener">Begleitete Reisen ↗</a></li>
              <li><a href="https://lebenpflegenreisen.de/sitzwachen" target="_blank" rel="noopener">Sitzwachen ↗</a></li>
              <li><a href="https://lebenpflegenreisen.de/ehrenamt" target="_blank" rel="noopener">Ehrenamt ↗</a></li>
            </ul>
          </div>
          <div class="footer-col">
            <h4>Mein Konto</h4>
            <ul>
              ${session ? `
                <li><a href="${LPR.roleTarget ? LPR.roleTarget(session.role) : 'mein-bereich.html'}">Mein Bereich</a></li>
                <li><a href="profil.html">Profil</a></li>
                <li><a href="#" onclick="LPR.logout().then(function(){ location.href='index.html'; }); return false;">Abmelden</a></li>
              ` : `
                <li><a href="login.html">Einloggen</a></li>
                <li><a href="mitmachen/?src=portal-footer">Ehrenamtlich mitmachen</a></li>
              `}
              <li><a href="barrierefreiheit.html">Barrierefreiheit</a></li>
            </ul>
          </div>
          <div class="footer-col">
            <h4>Rechtliches</h4>
            <ul>
              <li><a href="https://lebenpflegenreisen.de/impressum" target="_blank" rel="noopener">Impressum ↗</a></li>
              <li><a href="https://lebenpflegenreisen.de/datenschutz" target="_blank" rel="noopener">Datenschutz ↗</a></li>
            </ul>
          </div>
        </div>
        <div class="footer-bottom">
          <div>© 2026 Leben Pflegen Reisen e.V. · Berlin</div>
          <div>Kontakt: <a href="tel:+491743409116" style="color:var(--lime);">0174 3409116</a> · <a href="https://wa.me/491743409116" target="_blank" rel="noopener" style="color:var(--lime);">WhatsApp</a> · <a href="mailto:info@lebenpflegenreisen.de" style="color:var(--lime);">info@lebenpflegenreisen.de</a></div>
        </div>
      </div>
    `;
    document.body.appendChild(footer);
  }

  // Onboarding (seit 07.10.2026): Ehrenamtliche mit status 'pending' sind
  // noch nicht freigegeben. Sie sehen nur diese Seiten, alles andere fuehrt
  // zurueck zu ihrem Weg. Die eigentliche Sperre sitzt in der Datenbank
  // (Masern-Trigger, Buchungssperre) — das hier ist Fuehrung, kein Schutz.
  const ONBOARDING_ERLAUBT = ['onboarding.html', 'mitgliedsantrag-druck.html', 'profil.html',
    'anleitungen.html', 'passwort-neu.html', 'login.html', 'termin.html', 'index.html', ''];

  function imOnboarding() {
    const s = window.LPR && LPR.getSession && LPR.getSession();
    return !!(s && s.role === 'ehrenamt' && s.status === 'pending');
  }

  // Liefert true, wenn umgeleitet wird -- init() bricht dann ab, damit die
  // gesperrte Seite nicht noch Kopf, Fuss und Chatbot aufbaut.
  function halteImOnboarding() {
    if (!imOnboarding()) return false;
    const seite = (location.pathname.split('/').pop() || '').toLowerCase();
    if (ONBOARDING_ERLAUBT.includes(seite)) return false;
    location.replace('onboarding.html');
    return true;
  }

  window.LPR_Layout = {
    init: function(opts) {
      if (halteImOnboarding()) return;
      opts = opts || {};
      renderA11y();
      if (opts.header !== false) renderHeader(opts.page || '');
      if (opts.footer !== false) renderFooter();
      if (opts.chatbot !== false) loadChatbot();
      zeigeOffeneInteressenten();
      zeigeOnboardingOffen();
      zeigeAuswertungPunkt();
    },
    escapeHtml
  };

  /**
   * Zahl offener Interessenten-Meldungen ins Menue.
   *
   * Der Grund, warum diese Zahl ueberhaupt existiert: Eine Meldung, von der
   * niemand weiss, ist dasselbe wie keine Meldung. Genau dieser Fehler lag
   * vorher bei den Registrierungen vor — sie standen auf "pending" und niemand
   * bekam davon eine Nachricht. Die Mail an ehrenamt@ ist der eine Weg, diese
   * Zahl der zweite.
   *
   * Scheitert still: fehlt die Migration oder ist jemand kein Vorstand, bleibt
   * das Menue einfach ohne Zahl. Eine Fehlermeldung im Menue waere fuer alle
   * anderen Seiten laestig und fuer diese Zahl nicht wichtig genug.
   */
  async function zeigeOffeneInteressenten() {
    const el = document.getElementById('nav-interesse-zahl');
    if (!el || !window.LPR || !LPR.getSession) return;
    const s = LPR.getSession();
    if (!s || s.role !== 'admin') return;
    try {
      const sb = await LPR.supabase();
      const { data, error } = await sb.rpc('ehrenamt_interesse_offen');
      if (error || !data) return;
      menschenZahlen.interesse = Number(data) || 0;
      zeigeMenschenZahl();
    } catch (_) { /* still */ }
  }

  // Die Zahl an der Gruppe "Menschen" ist die Summe aus offenen Interessenten
  // und Onboarding-Faellen, bei denen der Verein am Zug ist: Eingeklappt waere
  // die Zahl am Eintrag "Onboarding" sonst unsichtbar. Der Titel sagt, woraus
  // sich die Summe zusammensetzt.
  const menschenZahlen = { interesse: 0, onboarding: 0 };
  function zeigeMenschenZahl() {
    const el = document.getElementById('nav-interesse-zahl');
    if (!el) return;
    const summe = menschenZahlen.interesse + menschenZahlen.onboarding;
    if (!summe) { el.hidden = true; return; }
    const teile = [];
    if (menschenZahlen.interesse) teile.push(menschenZahlen.interesse + ' offene Interessenten');
    if (menschenZahlen.onboarding) teile.push(menschenZahlen.onboarding + ' im Onboarding, Verein am Zug');
    el.textContent = summe;
    el.title = teile.join(', ');
    el.hidden = false;
  }

  /**
   * Zahl der Bewerbenden im Onboarding, bei denen der Verein am Zug ist
   * (RPC onboarding_offen_anzahl). Scheitert still wie die Interessenten-Zahl;
   * bei 0 bleibt das Abzeichen verborgen.
   */
  async function zeigeOnboardingOffen() {
    const el = document.getElementById('nav-onboarding-zahl');
    if (!el || !window.LPR || !LPR.getSession) return;
    const s = LPR.getSession();
    if (!s || s.role !== 'admin') return;
    try {
      const sb = await LPR.supabase();
      const { data, error } = await sb.rpc('onboarding_offen_anzahl');
      if (error || !data) return;
      el.textContent = data;
      el.hidden = false;
      menschenZahlen.onboarding = Number(data) || 0;
      zeigeMenschenZahl();
    } catch (_) { /* still */ }
  }

  /**
   * Menuepunkt "Auswertung" fuer Klinik-Konten mit Controlling-Zugang.
   *
   * Die Navigation wird synchron gebaut, das Kennzeichen steht in der
   * Datenbank. Statt das Menue auf die Abfrage warten zu lassen, steht der
   * Punkt bereits verborgen im Markup und wird hier nachtraeglich
   * eingeblendet — ein Menuepunkt, der einen Wimpernschlag spaeter erscheint,
   * ist besser als ein Menue, das einen Wimpernschlag spaeter erscheint.
   *
   * Scheitert still, genau wie die Interessenten-Zahl: ohne Antwort bleibt
   * der Punkt verborgen. Er ist ohnehin nur eine Abkuerzung — der eigentliche
   * Riegel steht in sitzwachen_auswertung(), und die Seite selbst weist ein
   * Konto ohne Zugang mit einem Satz ab.
   */
  async function zeigeAuswertungPunkt() {
    const el = document.getElementById('nav-auswertung');
    if (!el || !window.LPR || !LPR.getMyClinic) return;
    const s = LPR.getSession ? LPR.getSession() : null;
    if (!s || s.role !== 'klinik') return;
    try {
      const res = await LPR.getMyClinic();
      if (res.ok && res.details && res.details.controlling) el.hidden = false;
    } catch (_) { /* still */ }
  }

  function loadChatbot() {
    // Chatbot nur einmal laden
    if (document.getElementById('lpr-chatbot-script')) return;
    const s = document.createElement('script');
    s.id = 'lpr-chatbot-script';
    s.src = 'chatbot.js';
    s.defer = true;
    document.body.appendChild(s);
  }
})();
