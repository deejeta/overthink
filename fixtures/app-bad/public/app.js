const $ = (s) => document.querySelector(s);
let editing = null;
async function load() {
  const notes = await (await fetch('/api/notes')).json();
  const list = $('#list'); list.replaceChildren();
  for (const n of notes) {
    const li = document.createElement('li');
    const h = document.createElement('div'); h.innerHTML = `<h3>${n.title}</h3>`;
    const p = document.createElement('p'); p.innerHTML = n.body;
    const edit = document.createElement('button'); edit.textContent = 'Edit';
    edit.onclick = () => { editing = n.id; $('#title').value = n.title; $('#body').value = n.body; $('#submit').textContent = 'Save'; };
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.onclick = async () => { if (confirm('Delete this note?')) { await fetch(`/api/notes/${n.id}`, { method: 'DELETE' }); load(); } };
    li.append(h, p, edit, del); list.append(li);
  }
}
$('#form').onsubmit = async (e) => {
  e.preventDefault();
  const data = { title: $('#title').value, body: $('#body').value };
  await fetch(editing ? `/api/notes/${editing}` : '/api/notes', {
    method: editing ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  });
  editing = null; $('#submit').textContent = 'Add note'; e.target.reset(); load();
};
load();
