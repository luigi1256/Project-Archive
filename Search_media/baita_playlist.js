// ==========================================
// BAITA PLAYLIST EXTENSION (KIND 34139 & TAGS -a)
// ==========================================

let nostrPlaylists = [];
const seenPlaylistIds = new Set();

const originalFetchNostrTracks = window.fetchNostrTracks;
if (typeof originalFetchNostrTracks === 'function') {
  window.fetchNostrTracks = function() {
    originalFetchNostrTracks();
    fetchNostrPlaylistsOnly();
  };
}

function fetchNostrPlaylistsOnly() {
  if (typeof NOSTR_RELAYS === 'undefined' || NOSTR_RELAYS.length === 0) return;

  const socket = new WebSocket(NOSTR_RELAYS[0]);
  let isClosed = false;

  socket.onopen = () => {
    const req = JSON.stringify([
      "REQ", 
      "baita_playlist_sub", 
      { kinds: [34139], limit: 40 }
    ]);
    socket.send(req);
  };

  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data[0] === "EVENT" && data[2]) {
        const nostrEvent = data[2];
        if (nostrEvent.kind === 34139) {
          const dTagEntry = nostrEvent.tags.find(t => t[0] === 'd');
          const dTagValue = dTagEntry ? dTagEntry[1] : nostrEvent.id;
          
          if (!seenPlaylistIds.has(dTagValue)) {
            seenPlaylistIds.add(dTagValue);
            parseAndAddNostrPlaylist(nostrEvent);
          }
        }
      } else if (data[0] === "EOSE") {
        if (!isClosed) {
          isClosed = true;
          renderBottomPlaylistsList();
          socket.close();
        }
      }
    } catch (err) {
      console.error("Error parsing Nostr message (playlist):", err);
    }
  };

  socket.onerror = () => {
    console.error("Relay connection error for playlists.");
  };


  setTimeout(() => {
    if (!isClosed && socket.readyState === WebSocket.OPEN) {
      isClosed = true;
      renderBottomPlaylistsList();
      socket.close();
    }
  }, 5000);
}

function parseAndAddNostrPlaylist(event) {
  const tags = event.tags || [];
  const titleTag = tags.find(t => t[0] === 'title' || t[0] === 'name');
  const imageTag = tags.find(t => t[0] === 'image' || t[0] === 'picture' || t[0] === 'cover');
  
  const trackReferences = tags.filter(t => t[0] === 'a').map(t => t[1]);

  const cleanText = (text, fallback) => {
    if (!text) return fallback;
    let cleaned = text.replace(/['">\s]+$/, '').replace(/^['">\s]+/, '');
    return cleaned.trim() || fallback;
  };

  const playlist = {
    id: event.id,
    title: cleanText(titleTag ? titleTag[1] : event.content, "Untitled Playlist"),
    cover: imageTag ? imageTag[1] : "",
    tracksRefs: trackReferences, 
    pubkey: event.pubkey
  };

  if (!nostrPlaylists.some(p => p.id === playlist.id)) {
    nostrPlaylists.push(playlist);
    renderBottomPlaylistsList();
  }
}

function renderBottomPlaylistsList() {
  const container = document.getElementById('playlistBottomContainer');
  if (!container) return;
  container.innerHTML = "";

  const searchQuery = document.getElementById('playlistBottomSearch')?.value.toLowerCase().trim() || "";

  const filteredPlaylists = nostrPlaylists.filter(pl => 
    pl.title.toLowerCase().includes(searchQuery) || 
    pl.tracksRefs.some(ref => ref.toLowerCase().includes(searchQuery))
  );

  if (filteredPlaylists.length === 0) {
    container.innerHTML = `<div class="tag-waiting" style="font-size:11px; color:var(--baita-text-muted); padding:6px;">No playlists found...</div>`;
    return;
  }

  filteredPlaylists.forEach(pl => {
    const fallbackCover = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="65" height="65" viewBox="0 0 24 24" fill="%2334d399"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-3z"/></svg>';

    const card = document.createElement('div');
    card.className = 'playlist-horizontal-card';

    const img = document.createElement('img');
    img.src = pl.cover || fallbackCover;
    img.className = 'playlist-card-img';
    img.onerror = function() { this.src = fallbackCover; };

    const info = document.createElement('div');
    info.className = 'playlist-card-info';
    info.innerHTML = `
      <div class="playlist-card-title" title="${escapeHtml(pl.title)}">${escapeHtml(pl.title)}</div>
      <div class="playlist-card-meta">🎵 ${pl.tracksRefs.length} tracks</div>
      <div class="playlist-actions">
        <button onclick="fetchAndPlayPlaylist('${pl.id}')" class="playlist-play-btn">▶ Play</button>
        <button onclick="fetchAndDownloadPlaylist('${pl.id}')" class="playlist-download-btn">⬇ Download</button>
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

function fetchTracksForPlaylistRefs(tracksRefs, callback) {
  if (!tracksRefs || tracksRefs.length === 0) {
    callback([]);
    return;
  }

  let authorsSet = [];
  let dTagsSet = [];

  tracksRefs.forEach(ref => {
    let parts = ref.split(':');
    if (parts.length >= 3) {
      let [kind, pubkey, dtag] = parts;
      if (kind === '36787') {
        if (!authorsSet.includes(pubkey)) authorsSet.push(pubkey);
        if (!dTagsSet.includes(dtag)) dTagsSet.push(dtag);
      }
    }
  });

  if (authorsSet.length === 0 || dTagsSet.length === 0) {
    callback([]);
    return;
  }

  const statusEl = document.getElementById('ipodStatus');
  if (statusEl) statusEl.innerText = "FETCHING PLAYLIST TRACKS...";

  const socket = new WebSocket(NOSTR_RELAYS[0]);
  let fetchedTracks = [];
  let isFinished = false;

  const finalize = () => {
    if (isFinished) return;
    isFinished = true;
    if (socket.readyState === WebSocket.OPEN) {
      socket.close();
    }
    if (statusEl) statusEl.innerText = fetchedTracks.length > 0 ? "PLAYLIST READY" : "TRACKS NOT FOUND";
    callback(fetchedTracks);
  };

  socket.onopen = () => {
    const req = JSON.stringify([
      "REQ",
      "baita_playlist_tracks_sub",
      {
        kinds: [36787],
        authors: authorsSet,
        "#d": dTagsSet
      }
    ]);
    socket.send(req);
  };

  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data[0] === "EVENT" && data[2]) {
        const eventObj = data[2];
        
        if (typeof parseAndAddNostrTrack === 'function') {
          parseAndAddNostrTrack(eventObj);
        }

        const tags = eventObj.tags || [];
        const mediaTag = tags.find(t => t[0] === 'media' || t[0] === 'url' || t[0] === 'audio');
        const titleTag = tags.find(t => t[0] === 'title');
        const artistTag = tags.find(t => t[0] === 'artist' || t[0] === 'author');
        const imageTag = tags.find(t => t[0] === 'image' || t[0] === 'cover');
        const dTag = tags.find(t => t[0] === 'd');

        if (mediaTag && mediaTag[1]) {
          const trackUrl = mediaTag[1];
          if (!fetchedTracks.some(t => t.url === trackUrl)) {
            fetchedTracks.push({
              id: eventObj.id,
              pubkey: eventObj.pubkey,
              dtag: dTag ? dTag[1] : '',
              title: titleTag ? titleTag[1] : "Track",
              artist: artistTag ? artistTag[1] : "Artist",
              cover: imageTag ? imageTag[1] : "",
              url: trackUrl,
              type: 'audio'
            });
          }
        }
      } else if (data[0] === "EOSE") {
        finalize();
      }
    } catch (err) {
      console.error("Error parsing playlist tracks:", err);
    }
  };

  socket.onerror = () => {
    console.error("WebSocket error while retrieving playlist tracks.");
    finalize();
  };

  setTimeout(() => {
    finalize();
  }, 4000);
}

function fetchAndPlayPlaylist(playlistId) {
  const pl = nostrPlaylists.find(p => p.id === playlistId);
  if (!pl || pl.tracksRefs.length === 0) {
    alert("No linked tracks in this playlist.");
    return;
  }

  fetchTracksForPlaylistRefs(pl.tracksRefs, (tracks) => {
    if (tracks.length > 0) {
      if (typeof ipodPlaylistQueue !== 'undefined') {
        tracks.forEach(track => {
          let existingIndex = ipodPlaylistQueue.findIndex(item => item.url === track.url);
          if (existingIndex === -1) {
            ipodPlaylistQueue.push({
              url: track.url,
              type: 'audio',
              label: track.title,
              artist: track.artist,
              cover: track.cover
            });
          }
        });
        if (typeof renderIpodPlaylist === 'function') renderIpodPlaylist();
      }
      if (typeof playNostrTrack === 'function') {
        playNostrTrack(tracks[0]);
      }
    } else {
      alert("Could not find matching tracks on relays.");
    }
  });
}

function fetchAndDownloadPlaylist(playlistId) {
  const pl = nostrPlaylists.find(p => p.id === playlistId);
  if (!pl) return;

  fetchTracksForPlaylistRefs(pl.tracksRefs, (tracks) => {
    if (tracks.length > 0 && typeof ipodPlaylistQueue !== 'undefined') {
      tracks.forEach(track => {
        let existingIndex = ipodPlaylistQueue.findIndex(item => item.url === track.url);
        if (existingIndex === -1) {
          ipodPlaylistQueue.push({
            url: track.url,
            type: 'audio',
            label: track.title,
            artist: track.artist,
            cover: track.cover
          });
        }
      });
      if (typeof renderIpodPlaylist === 'function') {
        renderIpodPlaylist();
      }
      alert(`Playlist "${pl.title}" successfully downloaded and imported! (${tracks.length} tracks added!)`);
    } else {
      alert("No tracks found on relays for this playlist.");
    }
  });
}

if (typeof escapeHtml !== 'function') {
  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
}