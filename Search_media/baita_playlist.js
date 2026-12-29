// ==========================================
// BAITA PLAYLIST EXTENSION (KIND 34139, 36787 & naddr)
// ==========================================

let nostrPlaylists = [];
const seenPlaylistIds = new Set();

const FALLBACK_PLAYLIST_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
    'wss://offchain.pub',
  'wss://relay.ditto.pub',
  'wss://relay.primal.net'
];

function getPlaylistRelays() {
  if (typeof NOSTR_RELAYS !== 'undefined' && Array.isArray(NOSTR_RELAYS) && NOSTR_RELAYS.length > 0) {
    return [...new Set([...NOSTR_RELAYS, ...FALLBACK_PLAYLIST_RELAYS])];
  }
  return FALLBACK_PLAYLIST_RELAYS;
}

function cleanPlaylistText(text, fallback) {
  if (!text) return fallback;
  const cleaned = String(text).replace(/['">\s]+$/, '').replace(/^['">\s]+/, '').trim();
  return cleaned || fallback;
}

function getEventTagValue(event, names) {
  const tags = event?.tags || [];
  for (const name of names) {
    const found = tags.find(t => t[0] === name && t[1]);
    if (found) return found[1];
  }
  return '';
}

function setPlaylistStatus(text) {
  const ipodStatus = document.getElementById('ipodStatus');
  if (ipodStatus) ipodStatus.innerText = text;
  const statusEl = document.getElementById('statusText');
  if (statusEl) statusEl.textContent = text;
}

// --- Decoder bech32 per naddr1... ---
const BAITA_BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function baitaBech32Decode(str) {
  const s = String(str || '').trim().toLowerCase();
  const pos = s.lastIndexOf('1');
  if (pos < 1 || pos + 7 > s.length) return null;
  const hrp = s.slice(0, pos);
  const words = [];
  for (let i = pos + 1; i < s.length - 6; i++) {
    const v = BAITA_BECH32_CHARSET.indexOf(s[i]);
    if (v === -1) return null;
    words.push(v);
  }
  return { hrp, words };
}

function baitaConvertBits(data, fromBits, toBits, pad = false) {
  let acc = 0;
  let bits = 0;
  const out = [];
  const maxv = (1 << toBits) - 1;
  for (const v of data) {
    acc = (acc << fromBits) | v;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad && bits > 0) out.push((acc << (toBits - bits)) & maxv);
  return new Uint8Array(out);
}

function baitaBytesToHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function decodeNaddr(naddr) {
  const decoded = baitaBech32Decode(naddr);
  if (!decoded || decoded.hrp !== 'naddr') return null;
  const bytes = baitaConvertBits(decoded.words, 5, 8, false);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();

  let offset = 0;
  let identifier = '';
  let pubkey = '';
  let kind = 0;
  const relays = [];

  while (offset + 2 <= bytes.length) {
    const type = bytes[offset++];
    const len = bytes[offset++];
    if (offset + len > bytes.length) break;
    const slice = bytes.subarray(offset, offset + len);
    offset += len;

    if (type === 0) identifier = decoder.decode(slice);
    else if (type === 1) relays.push(decoder.decode(slice));
    else if (type === 2) pubkey = baitaBytesToHex(slice);
    else if (type === 3 && len === 4) kind = view.getUint32(offset - len, false);
  }

  if (!pubkey || !kind) return null;
  return { identifier, pubkey, kind, relays };
}

// --- Query Nostr multi-relay ---
function queryPlaylistRelays(filter, relays = getPlaylistRelays(), timeoutMs = 4000) {
  return new Promise(resolve => {
    const events = new Map();
    const list = Array.isArray(relays) && relays.length ? relays : FALLBACK_PLAYLIST_RELAYS;
    let pending = list.length;

    const done = () => {
      pending -= 1;
      if (pending <= 0) resolve(Array.from(events.values()));
    };

    list.forEach((url, idx) => {
      let socket;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        try { socket && socket.close(); } catch (_) {}
        done();
      };

      try {
        socket = new WebSocket(url);
      } catch (_) {
        return finish();
      }

      const timer = setTimeout(finish, timeoutMs);
      const subId = 'baita_pl_' + idx + '_' + Math.random().toString(36).slice(2, 7);

      socket.onopen = () => {
        socket.send(JSON.stringify(['REQ', subId, filter]));
      };

      socket.onmessage = event => {
        try {
          const data = JSON.parse(event.data);
          if (data[0] === 'EVENT' && data[2]?.id) {
            events.set(data[2].id, data[2]);
          } else if (data[0] === 'EOSE') {
            clearTimeout(timer);
            finish();
          }
        } catch (err) {
          console.error('Error parsing Nostr message (playlist):', err);
        }
      };

      socket.onerror = () => {
        clearTimeout(timer);
        finish();
      };
    });
  });
}

// Hook compatibile col vecchio codice
const originalFetchNostrTracks = window.fetchNostrTracks;
if (typeof originalFetchNostrTracks === 'function') {
  window.fetchNostrTracks = function () {
    originalFetchNostrTracks();
    fetchNostrPlaylistsOnly();
  };
}

function parseTrackEventForPlaylist(eventObj) {
  if (typeof parseAndAddNostrTrack === 'function') {
    parseAndAddNostrTrack(eventObj);
  }

  const tags = eventObj.tags || [];
  const mediaTag = tags.find(t => t[0] === 'media' || t[0] === 'url' || t[0] === 'audio');
  const titleTag = tags.find(t => t[0] === 'title');
  const artistTag = tags.find(t => t[0] === 'artist' || t[0] === 'author');
  const imageTag = tags.find(t => t[0] === 'image' || t[0] === 'cover');
  const dTag = tags.find(t => t[0] === 'd');

  if (!mediaTag || !mediaTag[1]) return null;

  return {
    id: eventObj.id,
    pubkey: eventObj.pubkey,
    dtag: dTag ? dTag[1] : '',
    title: titleTag ? titleTag[1] : 'Track',
    artist: artistTag ? artistTag[1] : 'Artist',
    cover: imageTag ? imageTag[1] : '',
    url: mediaTag[1],
    type: 'audio'
  };
}

function parseAndAddNostrPlaylist(event) {
  const tags = event.tags || [];
  const titleTag = tags.find(t => t[0] === 'title' || t[0] === 'name');
  const imageTag = tags.find(t => t[0] === 'image' || t[0] === 'picture' || t[0] === 'cover');
  const dTag = tags.find(t => t[0] === 'd');
  const trackReferences = tags.filter(t => t[0] === 'a' && t[1]).map(t => t[1]);

  const playlist = {
    id: event.id,
    d: dTag ? dTag[1] : event.id,
    title: cleanPlaylistText(titleTag ? titleTag[1] : event.content, 'Untitled Playlist'),
    cover: imageTag ? imageTag[1] : '',
    tracksRefs: trackReferences,
    pubkey: event.pubkey
  };

  if (!nostrPlaylists.some(p => p.id === playlist.id)) {
    nostrPlaylists.push(playlist);
    renderBottomPlaylistsList();
  }
  return playlist;
}

async function fetchNostrPlaylistsOnly() {
  setPlaylistStatus('LOADING PLAYLISTS...');
  const events = await queryPlaylistRelays({ kinds: [34139], limit: 40 });

  events.forEach(nostrEvent => {
    if (nostrEvent.kind === 34139) {
      const dTagEntry = (nostrEvent.tags || []).find(t => t[0] === 'd');
      const dTagValue = dTagEntry ? dTagEntry[1] : nostrEvent.id;
      if (!seenPlaylistIds.has(dTagValue)) {
        seenPlaylistIds.add(dTagValue);
        parseAndAddNostrPlaylist(nostrEvent);
      }
    }
  });

  renderBottomPlaylistsList();
  setPlaylistStatus(nostrPlaylists.length > 0 ? 'PLAYLISTS READY' : 'NO PLAYLISTS');
}

function renderBottomPlaylistsList() {
  const container = document.getElementById('playlistBottomContainer');
  if (!container) return;
  container.innerHTML = '';

  const searchQuery = (document.getElementById('playlistBottomSearch')?.value || '').toLowerCase().trim();

  const filteredPlaylists = nostrPlaylists.filter(pl =>
    pl.title.toLowerCase().includes(searchQuery) ||
    (pl.d || '').toLowerCase().includes(searchQuery) ||
    pl.tracksRefs.some(ref => ref.toLowerCase().includes(searchQuery))
  );

  if (filteredPlaylists.length === 0) {
    container.innerHTML = `<div class="tag-waiting" style="font-size:11px; color:var(--baita-text-muted); padding:6px;">No playlists found...</div>`;
    return;
  }

  const fallbackCover = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="65" height="65" viewBox="0 0 24 24" fill="%2334d399"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-3z"/></svg>';

  filteredPlaylists.forEach(pl => {
    const card = document.createElement('div');
    card.className = 'playlist-horizontal-card';

    const img = document.createElement('img');
    img.src = pl.cover || fallbackCover;
    img.className = 'playlist-card-img';
    img.onerror = function () { this.src = fallbackCover; };

    const info = document.createElement('div');
    info.className = 'playlist-card-info';
    info.innerHTML = `
      <div class="playlist-card-title" title="${escapeHtml(pl.title)}">${escapeHtml(pl.title)}</div>
      <div class="playlist-card-meta">🎵 ${pl.tracksRefs.length} tracks</div>
      <div class="playlist-actions">
        <button type="button" onclick="fetchAndPlayPlaylist('${pl.id}')" class="playlist-play-btn">▶ Play</button>
        <button type="button" onclick="fetchAndDownloadPlaylist('${pl.id}')" class="playlist-download-btn">⬇ Queue</button>
      </div>
    `;

    card.appendChild(img);
    card.appendChild(info);
    container.appendChild(card);
  });
}

function filterBottomPlaylists() {
  renderBottomPlaylistsList();
}

async function fetchTracksForPlaylistRefs(tracksRefs, callback, relays = getPlaylistRelays()) {
  if (!tracksRefs || tracksRefs.length === 0) {
    callback([]);
    return;
  }

  const parsedRefs = tracksRefs
    .map(ref => {
      const [kindStr, pubkey, dtag] = String(ref).split(':');
      return { ref, kind: Number(kindStr), pubkey, dtag };
    })
    .filter(item => !Number.isNaN(item.kind) && item.pubkey && item.dtag);

  if (parsedRefs.length === 0) {
    callback([]);
    return;
  }

  setPlaylistStatus('FETCHING PLAYLIST TRACKS...');

  const kinds = [...new Set(parsedRefs.map(r => r.kind))];
  const authors = [...new Set(parsedRefs.map(r => r.pubkey))];
  const dTags = [...new Set(parsedRefs.map(r => r.dtag))];

  const events = await queryPlaylistRelays({
    kinds,
    authors,
    '#d': dTags
  }, relays);

  const byCoord = new Map();
  events.forEach(eventObj => {
    const dTag = getEventTagValue(eventObj, ['d']);
    const track = parseTrackEventForPlaylist(eventObj);
    if (track) {
      byCoord.set(`${eventObj.kind}:${eventObj.pubkey}:${dTag}`, track);
    }
  });

  const orderedTracks = [];
  const seenUrls = new Set();
  parsedRefs.forEach(item => {
    const coord = `${item.kind}:${item.pubkey}:${item.dtag}`;
    const track = byCoord.get(coord);
    if (track && track.url && !seenUrls.has(track.url)) {
      seenUrls.add(track.url);
      orderedTracks.push(track);
    }
  });

  setPlaylistStatus(orderedTracks.length > 0 ? 'PLAYLIST READY' : 'TRACKS NOT FOUND');
  callback(orderedTracks);
}

function applyTracksToPlayer(tracks, { replaceQueue = false, autoplay = true } = {}) {
  if (!tracks || tracks.length === 0) return;

  if (Array.isArray(window.ipodPlaylistQueue)) {
    if (replaceQueue) {
      window.ipodPlaylistQueue.length = 0;
    }
    tracks.forEach(track => {
      if (!window.ipodPlaylistQueue.some(item => item.url === track.url)) {
        window.ipodPlaylistQueue.push({
          url: track.url,
          type: 'audio',
          label: track.title,
          artist: track.artist,
          cover: track.cover
        });
      }
    });
    if (typeof window.renderIpodPlaylist === 'function') {
      window.renderIpodPlaylist();
    }
  }

  if (typeof window.baitaSetPlaylistQueue === 'function') {
    window.baitaSetPlaylistQueue(tracks, { autoplay });
    return;
  }

  if (autoplay) {
    if (typeof window.playNostrTrack === 'function') {
      window.playNostrTrack(tracks[0]);
    } else {
      const audio = document.getElementById('ipodAudioPlayer') || document.querySelector('audio');
      if (audio) {
        audio.src = tracks[0].url;
        audio.play().catch(() => {});
      }
    }
  }
}

function fetchAndPlayPlaylist(playlistId) {
  const pl = nostrPlaylists.find(p => p.id === playlistId);
  if (!pl || pl.tracksRefs.length === 0) {
    alert('No linked tracks in this playlist.');
    return;
  }

  fetchTracksForPlaylistRefs(pl.tracksRefs, tracks => {
    if (tracks.length > 0) {
      applyTracksToPlayer(tracks, { replaceQueue: true, autoplay: true });
    } else {
      alert('Could not find matching tracks on relays.');
    }
  });
}

function fetchAndDownloadPlaylist(playlistId) {
  const pl = nostrPlaylists.find(p => p.id === playlistId);
  if (!pl) return;

  fetchTracksForPlaylistRefs(pl.tracksRefs, tracks => {
    if (tracks.length > 0) {
      applyTracksToPlayer(tracks, { replaceQueue: false, autoplay: false });
      alert(`Playlist "${pl.title}" added to queue (${tracks.length} tracks).`);
    } else {
      alert('No tracks found on relays for this playlist.');
    }
  });
}

async function searchAndPlayNaddr(naddrInput) {
  const info = decodeNaddr(naddrInput);
  if (!info) {
    setPlaylistStatus('INVALID NADDR');
    alert('naddr non valido.');
    return;
  }

  const relays = info.relays.length ? [...new Set([...info.relays, ...getPlaylistRelays()])] : getPlaylistRelays();
  setPlaylistStatus(`SEARCHING KIND ${info.kind}...`);

  const filter = {
    kinds: [info.kind],
    authors: [info.pubkey],
    limit: 5
  };
  if (info.identifier) filter['#d'] = [info.identifier];

  const events = await queryPlaylistRelays(filter, relays);
  if (!events.length) {
    setPlaylistStatus('NADDR NOT FOUND');
    alert('Nessun evento trovato per questo naddr.');
    return;
  }

  const ev = events[0];

  if (info.kind === 34139) {
    const pl = parseAndAddNostrPlaylist(ev);
    fetchTracksForPlaylistRefs(pl.tracksRefs, tracks => {
      if (tracks.length > 0) {
        applyTracksToPlayer(tracks, { replaceQueue: true, autoplay: true });
      } else {
        alert('Playlist trovata, ma nessun brano risolto sui relay.');
      }
    }, relays);
    return;
  }

  const track = parseTrackEventForPlaylist(ev);
  if (!track) {
    setPlaylistStatus('NO AUDIO URL');
    alert('Evento trovato ma senza URL audio.');
    return;
  }

  setPlaylistStatus('PLAYING NADDR TRACK');
  applyTracksToPlayer([track], { replaceQueue: true, autoplay: true });
}

window.searchAndPlayNaddr = searchAndPlayNaddr;
window.fetchNostrPlaylistsOnly = fetchNostrPlaylistsOnly;

if (typeof escapeHtml !== 'function') {
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
}

    document.getElementById('loadNaddrBtn')?.addEventListener('click', () => {
  const val = document.getElementById('naddrInput')?.value || '';             
  window.searchAndPlayNaddr(val);                                             
});                                                                           