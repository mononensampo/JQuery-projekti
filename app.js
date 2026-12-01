// Vaatii, että jQuery ladataan index.html:ssä ENNEN tätä tiedostoa.
// Ulkoasu tehdään Tailwindin apuluokilla, jotka on kirjoitettu suoraan alla oleviin HTML-pohjiin.
// Tailwind CDN huomaa dynaamisesti lisätyt luokat automaattisesti.

// Artistit, jotka näkyvät listassa sivun avautuessa. Muokkaa vapaasti.
const DEFAULT_ARTISTS = [
  "Radiohead", "Daft Punk", "Björk", "Kendrick Lamar", "Taylor Swift",
  "Nightwish", "Queen", "Massive Attack", "Billie Eilish",
  "Arctic Monkeys", "Miles Davis", "Rammstein",
];

// Last.fm palauttaa tämän harmaan tähtikuvan, kun kohteella ei ole oikeaa kuvaa.
const PLACEHOLDER_HASH = "2a96cbd8b46e442fc41c2b86b821562f";

// jQuery-oliot. <dialog> tarvitsee varsinaisen elementin metodeja showModal() ja close() varten.
const main = $("#main");
const dialogEl = $("#album-dialog")[0];
const dialog = $(dialogEl);
const dialogBody = $("#album-body");

const state = { artists: [...DEFAULT_ARTISTS], current: null };
const cache = new Map();
let artistRequest = 0;
let albumRequest = 0;

// Ohitetaan häivytysanimaatio, jos käyttäjä on valinnut vähennetyn liikkeen.
const motionOk = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- Tailwind-luokat, joita käytetään monessa paikassa ---------- */
const ui = {
  sectionTitle: "mb-4 font-display text-[1.6rem] font-bold tracking-[-0.02em]",
  statsRow: "flex flex-wrap gap-x-6 gap-y-1.5",
  tagList: "flex flex-wrap gap-2",
  tag: "rounded-full px-3 py-1 text-[0.9rem]",
  noticeBox: "mx-auto mt-[12vh] max-w-[56ch] rounded-[20px] bg-wine-deep p-8",
  noticeTitle: "mb-2.5 font-display text-[1.8rem] font-bold tracking-[-0.02em]",
  noticeText: "mb-2.5 text-mist",
  artistBtn:
    "flex items-center gap-3 whitespace-nowrap rounded-[14px] px-2.5 py-2 text-left text-snow " +
    "hover:bg-black/35 desk:w-full desk:whitespace-normal " +
    "aria-[current=true]:bg-ash aria-[current=true]:font-semibold aria-[current=true]:text-black " +
    "aria-[current=true]:hover:bg-ash",
};

/* ---------- Apufunktiot ---------- */
const esc = (value = "") =>
  String(value).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));

// Last.fm palauttaa taulukon sijaan yksittäisen olion, kun kohteita on vain yksi.
const toArray = (x) => (Array.isArray(x) ? x : x ? [x] : []);

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const formatCount = (n) => compact.format(Number(n) || 0);

function formatDuration(seconds) {
  const s = Number(seconds);
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Last.fm:n tekstit sisältävät HTML-linkkejä; jätetään vain pelkkä teksti.
function cleanText(html = "") {
  const text = $("<div>").html(html).text();
  return text.replace(/\s*Read more on Last\.fm.*$/s, "").trim();
}

function imageOf(images) {
  const list = toArray(images).filter((img) => img["#text"] && !img["#text"].includes(PLACEHOLDER_HASH));
  const best = list.find((img) => img.size === "extralarge") || list[list.length - 1];
  return best ? best["#text"] : "";
}

const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// Albumin kansi levylautasen kanssa. Käytössä sekä albumiruudukossa että albumi-ikkunassa.
// discClass: levylautasen liikkeen luokat (ruudukossa hover, ikkunassa animaatio).
function sleeveHtml({ cover, alt = "", discClass = "", lazy = false }) {
  const image = cover
    ? `<img src="${esc(cover)}" alt="${esc(alt)}" class="h-full w-full object-cover"${lazy ? ' loading="lazy"' : ""}>`
    : `<span class="grid h-full place-items-center font-display text-[2.4rem] text-ash">♪</span>`;
  return `
    <span class="relative mb-2.5 block">
      <span class="disc ${discClass}"></span>
      <span class="relative z-[1] block aspect-square overflow-hidden rounded bg-wine-deep shadow-[0_10px_22px_rgba(0,0,0,0.7)]">${image}</span>
    </span>`;
}

// Kutsuu Netlify-funktiota, joka piilottaa API-avaimen.
// $.getJSON palauttaa lupauksen kaltaisen olion, joten await ja Promise.all toimivat sen kanssa.
async function lastfm(method, params = {}) {
  const url = "/.netlify/functions/lastfm?" + $.param({ method, ...params });
  if (cache.has(url)) return cache.get(url);

  let data;
  try {
    data = await $.getJSON(url);
  } catch (jqXHR) {
    if (jqXHR.status) throw new Error(`Last.fm answered with status ${jqXHR.status}.`);
    throw new Error("Could not reach the server.");
  }
  if (data.error) throw new Error(data.message || `Last.fm error ${data.error}.`);

  cache.set(url, data);
  return data;
}

/* ---------- Artistikuvat (TheAudioDB) ----------
   Last.fm lopetti oikeiden artistikuvien tarjoamisen, joten kuvat haetaan TheAudioDB:stä.
   "123" on TheAudioDB:n yhteinen ilmainen testiavain (kutsumäärää rajoitettu). */
const AUDIODB_KEY = "123";
const photoCache = new Map();

async function artistPhoto(name) {
  if (photoCache.has(name)) return photoCache.get(name);
  let result = null;
  try {
    const url = `https://www.theaudiodb.com/api/v1/json/${AUDIODB_KEY}/search.php?s=${encodeURIComponent(name)}`;
    const json = await $.getJSON(url);
    const artist = json.artists?.[0];
    if (artist?.strArtistThumb) {
      result = { thumb: artist.strArtistThumb, fanart: artist.strArtistFanart || "" };
    }
  } catch {
    // Kuvan puuttuminen ei haittaa: hero-alue käyttää taustana albumin kantta.
  }
  photoCache.set(name, result);
  return result;
}

/* ---------- Artistilista ---------- */
function renderList() {
  $("#artist-list").html(state.artists.map((name) => `
    <li>
      <button class="${ui.artistBtn}" data-artist="${esc(name)}" aria-current="${name === state.current}">
        <span class="grid size-9 flex-none place-items-center rounded-full bg-black font-display text-[0.85rem] font-bold text-ash">${esc(initials(name))}</span>
        <span>${esc(name)}</span>
      </button>
    </li>`).join(""));
}

function ensureInList(name) {
  if (!state.artists.some((n) => n.toLowerCase() === name.toLowerCase())) {
    state.artists.unshift(name);
  }
}

/* ---------- Artistisivu ---------- */
async function selectArtist(requestedName) {
  const id = ++artistRequest;
  state.current = requestedName;
  ensureInList(requestedName);
  renderList();
  main.stop(true, true).show().html(
    `<p class="mx-auto mt-[20vh] animate-pulse font-display text-[1.4rem] text-ash motion-reduce:animate-none">Loading ${esc(requestedName)}…</p>`
  );

  try {
    const params = { artist: requestedName, autocorrect: 1 };
    const [info, albums, tracks] = await Promise.all([
      lastfm("artist.getinfo", params),
      lastfm("artist.gettopalbums", { ...params, limit: 24 }),
      lastfm("artist.gettoptracks", { ...params, limit: 8 }),
    ]);
    if (id !== artistRequest) return; // uudempi klikkaus voitti

    // Käytetään Last.fm:n kirjoitusasua nimestä (esim. "radiohed" -> "Radiohead").
    const canonical = info.artist.name;
    if (canonical !== requestedName) {
      state.artists = [...new Set(state.artists.map((n) => (n === requestedName ? canonical : n)))];
      state.current = canonical;
    }
    renderList();
    renderArtist(info.artist, albums, tracks);
    main.hide().fadeIn(motionOk ? 250 : 0);
    $(window).scrollTop(0);
  } catch (error) {
    if (id !== artistRequest) return;
    if (!DEFAULT_ARTISTS.includes(requestedName)) {
      state.artists = state.artists.filter((n) => n !== requestedName);
      state.current = null;
      renderList();
    }
    renderError(error.message);
  }
}

function renderArtist(artist, albumsData, tracksData) {
  // Ohitetaan Last.fm:n "(null)"-merkinnät ja kaksoiskappaleina esiintyvät albumien nimet.
  const seen = new Set();
  const albums = toArray(albumsData.topalbums?.album).filter((a) => {
    const key = (a.name || "").toLowerCase();
    if (!a.name || a.name === "(null)" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const topTracks = toArray(tracksData.toptracks?.track).slice(0, 8);
  const maxPlays = Math.max(1, ...topTracks.map((t) => Number(t.playcount) || 0));
  const tags = toArray(artist.tags?.tag).slice(0, 5);
  const similar = toArray(artist.similar?.artist).slice(0, 6);
  const bio = cleanText(artist.bio?.summary);
  const heroCover = albums.map((a) => imageOf(a.image)).find(Boolean) || "";

  main.html(`
    <section class="hero relative isolate flex min-h-[280px] flex-wrap items-end gap-x-7 gap-y-6 overflow-hidden rounded-[22px] bg-wine p-[clamp(22px,4vw,40px)] text-white" ${heroCover ? `style="--cover:url('${esc(heroCover)}')"` : ""}>
      <div id="hero-photo" hidden class="aspect-square w-[clamp(120px,18vw,200px)] flex-none overflow-hidden rounded-2xl bg-wine-deep shadow-[0_12px_28px_rgba(0,0,0,0.6)]"></div>
      <div>
        <h2 class="font-display text-[clamp(2.8rem,8vw,6rem)] font-extrabold leading-[0.95] tracking-[-0.035em] [overflow-wrap:anywhere]">${esc(artist.name)}</h2>
        <p class="${ui.statsRow} mt-4 text-base">
          <span><strong class="mr-1 font-display text-[1.3rem]">${formatCount(artist.stats?.listeners)}</strong> listeners</span>
          <span><strong class="mr-1 font-display text-[1.3rem]">${formatCount(artist.stats?.playcount)}</strong> plays</span>
        </p>
        ${tags.length ? `<ul class="${ui.tagList} mt-4">${tags.map((t) => `<li class="${ui.tag} bg-white/20">${esc(t.name)}</li>`).join("")}</ul>` : ""}
      </div>
    </section>

    <div class="grid grid-cols-1 gap-10 desk:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section>
        <h3 class="${ui.sectionTitle}">About</h3>
        <p class="mb-3 max-w-[65ch] text-mist">${bio ? esc(bio) : "Last.fm has no biography for this artist yet."}</p>
        <a class="font-semibold text-snow underline underline-offset-[3px] hover:text-white" href="${esc(artist.url)}" target="_blank" rel="noopener">Read more on Last.fm</a>
      </section>

      <section>
        <h3 class="${ui.sectionTitle}">Top tracks</h3>
        ${topTracks.length ? `
          <ol>
            ${topTracks.map((t, i) => `
              <li class="grid grid-cols-[1.6rem_1fr_auto] items-baseline gap-x-2.5 gap-y-1 border-b border-ash/25 py-2">
                <span class="font-display font-bold text-ash">${i + 1}</span>
                <a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.name)}</a>
                <span class="text-[0.85rem] text-ash">${formatCount(t.playcount)} plays</span>
                <span class="col-start-2 col-end-4 h-[5px] rounded-[3px] bg-wine-bright" style="width:${Math.round(((Number(t.playcount) || 0) / maxPlays) * 100)}%"></span>
              </li>`).join("")}
          </ol>` : "<p>No top tracks found.</p>"}
      </section>
    </div>

    ${similar.length ? `
      <section>
        <h3 class="${ui.sectionTitle}">Similar artists</h3>
        <ul class="flex flex-wrap gap-2.5">
          ${similar.map((s) => `
            <li>
              <button class="chip rounded-full border-2 border-ash px-4 py-2 font-medium text-ash hover:border-wine-bright hover:bg-wine-bright hover:text-white" data-artist="${esc(s.name)}">${esc(s.name)}</button>
            </li>`).join("")}
        </ul>
      </section>` : ""}

    <section>
      <h3 class="${ui.sectionTitle}">Albums</h3>
      ${albums.length ? `
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-7 gap-y-[30px]">
          ${albums.map((a) => `
            <li>
              <button class="album group block w-full p-0 text-left" data-artist="${esc(artist.name)}" data-album="${esc(a.name)}">
                ${sleeveHtml({
                  cover: imageOf(a.image),
                  lazy: true,
                  discClass: "transition-transform duration-[350ms] ease-out group-hover:translate-x-[13%] group-focus-visible:translate-x-[13%] motion-reduce:transition-none",
                })}
                <span class="block font-display font-bold leading-[1.2] [overflow-wrap:anywhere]">${esc(a.name)}</span>
                <span class="block text-[0.85rem] text-ash">${formatCount(a.playcount)} plays</span>
              </button>
            </li>`).join("")}
        </ul>` : "<p>No albums found for this artist.</p>"}
    </section>`);

  // Ladataan kuva taustalla, jotta sivu ilmestyy heti.
  artistPhoto(artist.name).then((photo) => {
    const slot = $("#hero-photo");
    if (!photo || !slot.length || state.current !== artist.name) return;
    slot
      .html(`<img src="${esc(photo.thumb)}" alt="Photo of ${esc(artist.name)}" class="h-full w-full object-cover">`)
      .hide()
      .prop("hidden", false)
      .fadeIn(motionOk ? 400 : 0);
    if (photo.fanart) $(".hero").css("--cover", `url("${photo.fanart}")`);
  });
}

/* ---------- Albumi-ikkuna ---------- */
async function openAlbum(artistName, albumName) {
  const id = ++albumRequest;
  dialogBody.html(
    `<p class="animate-pulse px-10 py-[60px] text-center font-display text-[1.4rem] text-ash motion-reduce:animate-none">Loading ${esc(albumName)}…</p>`
  );
  if (!dialogEl.open) dialogEl.showModal();

  try {
    const data = await lastfm("album.getinfo", { artist: artistName, album: albumName, autocorrect: 1 });
    if (id !== albumRequest) return;
    renderAlbum(data.album);
  } catch (error) {
    if (id !== albumRequest) return;
    dialogBody.html(`
      <div class="relative">
        ${closeButton}
        <div class="px-10 py-[60px] text-center">
          <h2 class="mb-2 font-display text-2xl font-bold">Couldn't load this album</h2>
          <p class="text-mist">${esc(error.message)}</p>
        </div>
      </div>`);
  }
}

const closeButton = `<button class="absolute right-3.5 top-3.5 rounded-full bg-ash px-3.5 py-1.5 font-semibold text-black hover:bg-black hover:text-snow" data-close>Close</button>`;

function renderAlbum(album) {
  const cover = imageOf(album.image);
  const tags = toArray(album.tags?.tag).slice(0, 4);
  const tracks = toArray(album.tracks?.track);
  const wiki = cleanText(album.wiki?.summary);
  const totalSeconds = tracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0);

  dialogBody.html(`
    <div class="relative">
      ${closeButton}
      <div class="grid grid-cols-1 gap-[clamp(20px,4vw,40px)] p-[clamp(20px,4vw,40px)] desk:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div class="relative w-3/5 self-start desk:w-[82%]">
          ${sleeveHtml({
            cover,
            alt: `Cover of ${album.name}`,
            discClass: "animate-slide-out motion-reduce:translate-x-[24%] motion-reduce:animate-none",
          })}
        </div>

        <div class="pt-2 desk:pt-0">
          <h2 id="album-title" class="pr-[72px] font-display text-[clamp(1.8rem,4vw,2.6rem)] font-extrabold leading-[1.05] tracking-[-0.025em] [overflow-wrap:anywhere]">${esc(album.name)}</h2>
          <p class="mb-3.5 mt-1.5 text-mist">by ${esc(album.artist)}</p>
          <p class="${ui.statsRow} mb-3.5 text-[0.95rem]">
            <span><strong class="mr-1 font-display text-[1.15rem]">${formatCount(album.listeners)}</strong> listeners</span>
            <span><strong class="mr-1 font-display text-[1.15rem]">${formatCount(album.playcount)}</strong> plays</span>
            ${tracks.length ? `<span><strong class="mr-1 font-display text-[1.15rem]">${tracks.length}</strong> tracks${totalSeconds ? `, ${Math.round(totalSeconds / 60)} min` : ""}</span>` : ""}
          </p>
          ${tags.length ? `<ul class="${ui.tagList} mb-4">${tags.map((t) => `<li class="${ui.tag} bg-black/35">${esc(t.name)}</li>`).join("")}</ul>` : ""}
          ${wiki ? `<p class="mb-[18px] max-w-[60ch] text-[#e0e0e0]">${esc(wiki)}</p>` : ""}

          ${tracks.length ? `
            <ol class="max-h-[38vh] overflow-y-auto border-t border-snow/[0.22]">
              ${tracks.map((t, i) => `
                <li class="grid grid-cols-[2rem_1fr_auto] gap-2 border-b border-snow/[0.22] px-1 py-[9px]">
                  <span class="font-display font-bold text-ash">${i + 1}</span>
                  <a class="hover:underline" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.name)}</a>
                  <span class="text-ash tabular-nums">${formatDuration(t.duration)}</span>
                </li>`).join("")}
            </ol>` : `<p>Last.fm has no track list for this album.</p>`}
        </div>
      </div>
    </div>`);
}

/* ---------- Ilmoitukset ---------- */
function renderError(message) {
  main.html(`
    <div class="${ui.noticeBox}">
      <h2 class="${ui.noticeTitle}">Something went wrong</h2>
      <p class="${ui.noticeText}">${esc(message)}</p>
      <p class="${ui.noticeText}">Check your connection and API key, then pick an artist again.</p>
    </div>`);
}

function renderWelcome() {
  main.html(`
    <div class="${ui.noticeBox}">
      <h2 class="${ui.noticeTitle}">Choose an artist</h2>
      <p class="${ui.noticeText}">Select a name from the list to see their albums, top tracks and more. Click an album to open its track list.</p>
    </div>`);
}

function renderMissingKey() {
  main.html(`
    <div class="${ui.noticeBox}">
      <h2 class="${ui.noticeTitle}">Add your Last.fm API key</h2>
      <p class="${ui.noticeText}">Create a free key at <a class="underline" href="https://www.last.fm/api/account/create" target="_blank" rel="noopener">last.fm/api/account/create</a>, then paste it into the <code class="rounded-md bg-black px-1.5 py-0.5 text-snow">API_KEY</code> line at the top of <code class="rounded-md bg-black px-1.5 py-0.5 text-snow">app.js</code> and reload this page.</p>
    </div>`);
}

/* ---------- Tapahtumat ---------- */
// Delegoidut kuuntelijat: ne toimivat edelleen, kun sisältö piirretään uudelleen.
// Käytetään .attr()-metodia .data()-metodin sijaan, koska .data() muuttaa arvot kuten "311" numeroiksi.
$("#artist-list").on("click", "[data-artist]", function () {
  selectArtist($(this).attr("data-artist"));
});

main.on("click", ".album", function () {
  openAlbum($(this).attr("data-artist"), $(this).attr("data-album"));
});

main.on("click", ".chip", function () {
  selectArtist($(this).attr("data-artist"));
});

$("#search-form").on("submit", function (event) {
  event.preventDefault();
  const input = $("#search-input");
  const query = input.val().trim();
  if (!query) return;
  input.val("");
  selectArtist(query);
});

dialog.on("click", function (event) {
  // Tumman taustan (itse dialog-elementin) tai sulkupainikkeen klikkaus sulkee ikkunan.
  if (event.target === dialogEl || $(event.target).closest("[data-close]").length) {
    dialogEl.close();
  }
});

/* ---------- Käynnistys ---------- */
$(function () {
  renderWelcome();
  selectArtist(state.artists[0]);
});
