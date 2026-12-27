// Servidor das salas do Mushroom Rhythm (até 10 jogadores por sala)
import { DurableObject } from 'cloudflare:workers';

export default {
  fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/sala\/([A-Z0-9]{4,8})$/);
    if (!m || req.headers.get('Upgrade') !== 'websocket') return new Response('Salas do Mushroom Rhythm no ar.');
    return env.SALA.get(env.SALA.idFromName(m[1])).fetch(req);
  }
};

export class Sala extends DurableObject {
  async fetch() {
    const musica = await this.ctx.storage.get('musica');
    const [cliente, ws] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ws);
    if (this.abertos().length >= 10) {
      ws.send(JSON.stringify({ t: 'cheia' }));
      ws.close(1000, 'cheia');
    } else {
      const id = crypto.randomUUID().slice(0, 8);
      ws.serializeAttachment({ id, nome: 'Jogador', pronto: false, musica: '', p: 0, fim: false, jogando: false });
      ws.send(JSON.stringify({ t: 'oi', id }));
      if (musica && this.abertos().length > 1) ws.send(JSON.stringify({ t: 'musica', m: musica }));
      this.avisar();
    }
    return new Response(null, { status: 101, webSocket: cliente });
  }

  abertos() {
    return this.ctx.getWebSockets().filter(w => w.readyState === 1 && w.deserializeAttachment());
  }

  async webSocketMessage(ws, texto) {
    let m;
    try { m = JSON.parse(texto); } catch { return; }
    const j = ws.deserializeAttachment();
    if (!j) return;
    if (m.t === 'musica' && m.m) {
      await this.ctx.storage.put('musica', m.m);
      this.abertos().filter(w => w !== ws).forEach(w => w.send(JSON.stringify({ t: 'musica', m: m.m })));
      return;
    }
    if (m.t === 'nome') j.nome = String(m.nome).slice(0, 12) || 'Jogador';
    else if (m.t === 'pronto') { j.pronto = !!m.v; j.musica = String(m.musica || '').slice(0, 120); if (j.pronto) j.jogando = false; }
    else if (m.t === 'pts' || m.t === 'fim') { j.p = Number(m.p) || 0; if (m.t === 'fim') { j.fim = true; j.jogando = false; } }
    else return;
    ws.serializeAttachment(j);
    this.avisar();
    this.largar();
  }

  webSocketClose(ws) { this.saiu(ws); }
  webSocketError(ws) { this.saiu(ws); }

  saiu(ws) {
    ws.serializeAttachment(null);
    try { ws.close(1000); } catch {}
    this.avisar();
    this.largar();
  }

  // Começa quando todos estão prontos, com a mesma música
  largar() {
    const todos = this.abertos(), d = todos.map(w => w.deserializeAttachment());
    if (d.length < 2 || !d.every(j => j.pronto && j.musica === d[0].musica)) return;
    todos.forEach((w, i) => {
      w.serializeAttachment({ ...d[i], pronto: false, p: 0, fim: false, jogando: true });
      w.send(JSON.stringify({ t: 'vai' }));
    });
    this.avisar();
  }

  avisar() {
    const todos = this.abertos();
    const msg = JSON.stringify({ t: 'lista', j: todos.map(w => w.deserializeAttachment()) });
    todos.forEach(w => w.send(msg));
  }
}
