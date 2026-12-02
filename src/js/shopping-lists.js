// Shared shopping lists on inkopslista.html (supabase/migrations/…_shared_shopping_lists.sql): which list
// is open, whose it is and what the visitor may do with it, and for the owner, who is on it and the
// invitation links. Opening, syncing and losing a list is js/shopping-account.js; the list itself is
// app.js's. Nothing here without accounts or signed out: the guest list is the only one then.
const account = window.restfestAccount;
const shopping = window.restfestShopping;
const $ = selector => document.querySelector(selector);
const picker = $('[data-shopping-list-picker]');
const notice = $('[data-shopping-list-notice]');
const about = $('[data-shopping-list-about]');
const title = $('#shopping-panel-title');
const members = $('[data-shopping-sharing]');
const confirmer = $('[data-shopping-confirm]');
const roles = { editor: 'Kan redigera', viewer: 'Kan läsa' };
// The database's hints (create_shopping_invitation and the rest), in Swedish.
const problems = {
  members_full: 'Listan har redan 20 personer. Ta bort någon innan du bjuder in fler.',
  invitations_full: '20 inbjudningar väntar redan. Återkalla någon av dem först.',
  invitations_daily: 'Du har skapat många inbjudningar i dag. Försök igen i morgon.',
  title_long: 'Namnet får vara högst 80 tecken.',
};
// A shared list by the name its owner gave it, else by its owner: "Stugan", "Annas lista".
const listName = shared => shared?.title || (shared?.owner ? `${shared.owner}s lista` : 'Delad lista');
// The owner is naming their own list: the form stays while syncs render the page around it.
let renaming = false;
const people = count => `${count} ${count === 1 ? 'person' : 'personer'}`;
const signedIn = () => Boolean(account?.signedIn());

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}
function icon(name) {
  const node = element('i', { className: `fas fa-${name}` });
  node.setAttribute('aria-hidden', 'true');
  return node;
}

// A database function as the signed-in visitor. Throws an Error with a Swedish message.
async function call(name, args = {}) {
  if (!navigator.onLine) throw new Error('Du är offline. Delning behöver internet.');
  let result;
  try {
    result = await (await account.client()).rpc(name, args);
  } catch {
    throw new Error('Det gick inte att nå servern. Försök igen.');
  }
  if (result.error) throw new Error(problems[result.error.hint] ?? 'Det gick inte just nu. Försök igen.');
  return result.data;
}

function showNotice(message) {
  if (!notice) return;
  notice.textContent = message ?? '';
  notice.hidden = !message;
}

// The row of lists above the panel: only when there is more than the visitor's own.
function renderPicker(lists) {
  const choices = [{ id: null, label: lists.own?.title || 'Din lista' }, ...lists.shared.map(shared => ({ id: shared.id, label: listName(shared) }))];
  picker.hidden = !signedIn() || choices.length < 2;
  if (picker.hidden) { picker.replaceChildren(); return; }
  const open = lists.open?.id ?? null;
  const focused = document.activeElement?.closest?.('[data-shopping-list-choice]')?.dataset.shoppingListChoice;
  picker.replaceChildren(...choices.map(choice => {
    const button = element('button', { type: 'button', className: 'food-filter shopping-list-choice' }, choice.label);
    button.dataset.shoppingListChoice = choice.id ?? '';
    button.setAttribute('aria-pressed', String(choice.id === open));
    return button;
  }));
  if (focused !== undefined) picker.querySelector(`[data-shopping-list-choice="${CSS.escape(focused)}"]`)?.focus();
}

// The owner's form for their list's name, in place of the line under the title.
function renameForm(lists) {
  const input = element('input', { name: 'title', type: 'text', maxLength: 80, autocomplete: 'off', value: lists.own?.title ?? '', placeholder: 'T.ex. Hemma' });
  input.id = 'shopping-list-title';
  input.setAttribute('aria-describedby', 'shopping-list-title-hint');
  const cancel = element('button', { type: 'button', className: 'text-button' }, 'Avbryt');
  cancel.dataset.listRenameCancel = '';
  const status = element('p', { className: 'meta', id: 'shopping-list-title-hint' }, 'Alla som är med i listan ser namnet. Lämna tomt för att ta bort det.');
  status.setAttribute('role', 'status');
  const form = element('form', { className: 'shopping-list-rename' },
    element('label', { className: 'shopping-field', htmlFor: 'shopping-list-title' }, element('span', {}, 'Listans namn'), input),
    element('div', { className: 'shopping-list-rename-buttons' }, element('button', { type: 'submit', className: 'button' }, 'Spara'), cancel),
    status);
  form.dataset.listRename = '';
  return form;
}

// The line under the panel's title, with what the visitor can do with this list.
function renderAbout(lists) {
  if (!about) return;
  about.hidden = !signedIn();
  if (about.hidden) { about.replaceChildren(); return; }
  const open = lists.open;
  if (open) renaming = false;
  if (renaming) {
    if (!about.querySelector('[data-list-rename]')) {
      about.replaceChildren(renameForm(lists));
      about.querySelector('input').focus();
      about.querySelector('input').select();
    }
    return;
  }
  let text;
  let buttons;
  if (!open) {
    const count = Number(lists.own?.members ?? 0);
    text = count ? `Du delar listan med ${people(count)}.` : 'Bara du ser den här listan.';
    const name = element('button', { type: 'button', className: 'text-button' }, 'Byt namn ', icon('pen-to-square'));
    name.dataset.shoppingRename = '';
    const invite = element('button', { type: 'button', className: 'text-button' }, count ? 'Hantera delning ' : 'Bjud in ', icon('user-plus'));
    invite.dataset.shoppingInvite = '';
    invite.setAttribute('aria-haspopup', 'dialog');
    buttons = [name, invite];
  } else {
    const owner = open.owner ?? 'Ägaren';
    text = open.role === 'viewer'
      ? `${owner} delar listan med dig. Du kan läsa den men inte ändra den.`
      : `${owner} delar listan med dig. Du kan lägga till, bocka av och ändra varor.`;
    const leave = element('button', { type: 'button', className: 'text-button' }, 'Lämna listan');
    leave.dataset.shoppingLeave = open.id;
    leave.setAttribute('aria-haspopup', 'dialog');
    buttons = [leave];
  }
  // Keep focus on the same button across a re-render.
  const focused = about.contains(document.activeElement) ? Object.keys(document.activeElement.dataset ?? {})[0] : null;
  about.replaceChildren(element('p', { className: 'meta' }, text), ...buttons);
  if (focused) (buttons.find(button => focused in button.dataset) ?? buttons[0]).focus();
}

function render() {
  const lists = shopping?.lists?.() ?? { own: null, shared: [], open: null };
  if (title) title.textContent = lists.open ? listName(lists.open) : lists.own?.title || 'Din inköpslista';
  renderPicker(lists);
  renderAbout(lists);
  const message = shopping?.takeNotice?.();
  if (message !== undefined && message !== null) showNotice(message);
}

// Asks before leaving a list or removing someone. `after` runs once the dialog has closed after a
// successful `action`, to move focus: closing it returns focus to a button that may be gone by then.
function ask({ heading, text, ok, action, after }) {
  const error = confirmer.querySelector('[data-confirm-error]');
  const okButton = confirmer.querySelector('[data-confirm-ok]');
  confirmer.querySelector('[data-confirm-title]').textContent = heading;
  confirmer.querySelector('[data-confirm-text]').textContent = text;
  okButton.textContent = ok;
  okButton.disabled = false;
  error.hidden = true;
  okButton.onclick = async () => {
    okButton.disabled = true;
    error.hidden = true;
    try {
      await action();
      confirmer.close();
      after?.();
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
      okButton.disabled = false;
    }
  };
  confirmer.querySelector('[data-confirm-cancel]').onclick = () => confirmer.close();
  confirmer.showModal();
}

// The owner's sharing dialog.
const sharing = members && (() => {
  const form = members.querySelector('[data-invite-form]');
  const result = members.querySelector('[data-invite-result]');
  const link = members.querySelector('[data-invite-link]');
  const copy = members.querySelector('[data-invite-copy]');
  const send = members.querySelector('[data-invite-send]');
  const status = members.querySelector('[data-members-status]');
  const people = members.querySelector('[data-members-list]');
  const waiting = members.querySelector('[data-invitations-list]');
  let generation = 0;
  const date = value => new Date(value).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' });

  function roleSelect(member) {
    const select = element('select', { className: 'shopping-member-role' },
      ...Object.entries(roles).map(([value, label]) => element('option', { value, selected: value === member.role }, label)));
    select.setAttribute('aria-label', `Vad ${member.name ?? 'personen'} får göra`);
    select.dataset.memberRole = member.id;
    return select;
  }
  function show(data) {
    members.querySelector('[data-members-count]').textContent = data.members.length;
    members.querySelector('[data-members-empty]').hidden = data.members.length > 0;
    people.replaceChildren(...data.members.map(member => {
      const remove = element('button', { type: 'button', className: 'text-button' }, 'Ta bort');
      remove.dataset.memberRemove = member.id;
      remove.dataset.memberName = member.name ?? '';
      remove.setAttribute('aria-label', `Ta bort ${member.name ?? 'personen'} från listan`);
      remove.setAttribute('aria-haspopup', 'dialog');
      return element('li', { className: 'shopping-member' },
        element('span', { className: 'shopping-member-name' }, member.name ?? 'Utan namn'), roleSelect(member), remove);
    }));
    members.querySelector('[data-invitations]').hidden = !data.invitations.length;
    members.querySelector('[data-invitations-count]').textContent = data.invitations.length;
    waiting.replaceChildren(...data.invitations.map(invitation => {
      const cancel = element('button', { type: 'button', className: 'text-button' }, 'Återkalla');
      cancel.dataset.invitationCancel = invitation.id;
      cancel.setAttribute('aria-label', `Återkalla inbjudan som ${roles[invitation.role].toLowerCase()}, gäller till ${date(invitation.expires_at)}`);
      return element('li', { className: 'shopping-member' },
        element('span', { className: 'shopping-member-name' }, roles[invitation.role]),
        element('span', { className: 'meta' }, `Gäller till ${date(invitation.expires_at)}`), cancel);
    }));
  }
  async function load(current = generation) {
    const data = await call('shopping_list_sharing');
    if (current === generation && members.open) show(data);
  }
  function reset() {
    form.hidden = false;
    result.hidden = true;
    link.value = '';
    copy.textContent = 'Kopiera länk';
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const current = generation;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    status.textContent = 'Skapar en länk …';
    try {
      const invitation = await call('create_shopping_invitation', { access: form.elements.role.value });
      if (current !== generation) return;
      const url = new URL(assetUrl('inbjudan.html'), location.href);
      url.hash = new URLSearchParams({ i: invitation.id, s: invitation.secret }).toString();
      link.value = url.href;
      form.hidden = true;
      result.hidden = false;
      send.hidden = typeof navigator.share !== 'function';
      status.textContent = `Länken är klar. Den som öppnar den ${invitation.role === 'editor' ? 'kan redigera' : 'kan läsa'} listan.`;
      copy.focus();
      await load(current);
    } catch (error) {
      if (current === generation) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = 'Länken är kopierad';
      status.textContent = 'Klistra in länken i ett meddelande till den du bjuder in.';
    } catch {
      link.focus(); link.select();
      status.textContent = 'Kopiera den markerade länken och klistra in den i ett meddelande.';
    }
  });
  link.addEventListener('click', () => link.select());
  send.addEventListener('click', async () => {
    try { await navigator.share({ title: 'Inköpslista', text: 'Här är en inbjudan till min inköpslista.', url: link.value }); }
    catch (error) { if (error.name !== 'AbortError') status.textContent = 'Du kan dela genom att kopiera länken i stället.'; }
  });
  members.querySelector('[data-invite-again]').addEventListener('click', () => {
    reset();
    status.textContent = '';
    form.querySelector('input[name="role"]:checked').focus();
  });
  members.addEventListener('change', async event => {
    const select = event.target.closest('[data-member-role]');
    if (!select) return;
    const current = generation;
    select.disabled = true;
    try {
      await call('set_shopping_member_role', { member: select.dataset.memberRole, access: select.value });
      status.textContent = `Ändrat till ${roles[select.value].toLowerCase()}.`;
      await load(current);
    } catch (error) {
      status.textContent = error.message;
      await load(current).catch(() => {});
    } finally {
      select.disabled = false;
    }
  });
  members.addEventListener('click', async event => {
    const cancel = event.target.closest('[data-invitation-cancel]');
    const remove = event.target.closest('[data-member-remove]');
    const current = generation;
    if (cancel) {
      cancel.disabled = true;
      try {
        await call('cancel_shopping_invitation', { invitation: cancel.dataset.invitationCancel });
        status.textContent = 'Inbjudan är återkallad. Länken fungerar inte längre.';
        await load(current);
        members.querySelector('[data-invite-form] [type="submit"]').focus();
      } catch (error) {
        status.textContent = error.message;
        cancel.disabled = false;
      }
    } else if (remove) {
      const name = remove.dataset.memberName || 'personen';
      ask({
        heading: `Ta bort ${name}?`,
        text: `${name} kan inte längre se eller ändra listan. Det ${name} har lagt till ligger kvar. För att komma tillbaka behövs en ny inbjudan.`,
        ok: 'Ta bort',
        async action() {
          await call('remove_shopping_member', { member: remove.dataset.memberRemove });
          status.textContent = `${name} är borttagen från listan.`;
          await load(current);
          shopping.refreshLists();
        },
        after: () => members.querySelector('[data-invite-form] [type="submit"]').focus(),
      });
    }
  });
  members.querySelector('[data-members-close]').addEventListener('click', () => members.close());
  members.addEventListener('close', () => {
    generation++;
    reset();
    shopping.refreshLists();
  });
  return {
    async open() {
      generation++;
      reset();
      status.textContent = 'Hämtar …';
      show({ members: [], invitations: [] });
      members.showModal();
      form.querySelector('input[name="role"]:checked').focus();
      try {
        await load();
        if (status.textContent === 'Hämtar …') status.textContent = '';
      } catch (error) {
        status.textContent = error.message;
      }
    },
  };
})();

if (account && shopping && picker) {
  picker.addEventListener('click', event => {
    const button = event.target.closest('[data-shopping-list-choice]');
    if (!button) return;
    showNotice('');
    shopping.choose(button.dataset.shoppingListChoice || null);
    render();
  });
  about?.addEventListener('click', event => {
    if (event.target.closest('[data-shopping-rename]')) {
      showNotice('');
      renaming = true;
      render();
      return;
    }
    if (event.target.closest('[data-list-rename-cancel]')) {
      renaming = false;
      render();
      about.querySelector('[data-shopping-rename]')?.focus();
      return;
    }
    if (event.target.closest('[data-shopping-invite]')) {
      sharing.open();
      return;
    }
    const leave = event.target.closest('[data-shopping-leave]');
    if (!leave) return;
    const list = leave.dataset.shoppingLeave;
    const name = listName(shopping.lists().open);
    ask({
      heading: `Lämna ${name}?`,
      text: 'Du ser inte längre listan. Det du har lagt till ligger kvar. För att komma tillbaka behövs en ny inbjudan.',
      ok: 'Lämna listan',
      async action() {
        await call('leave_shopping_list', { list });
        shopping.left(list);
        showNotice(`Du har lämnat ${name}.`);
        render();
      },
      after: () => (picker.querySelector('[aria-pressed="true"]') ?? about.querySelector('button'))?.focus(),
    });
  });
  about?.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !event.target.closest('[data-list-rename]')) return;
    event.preventDefault();
    renaming = false;
    render();
    about.querySelector('[data-shopping-rename]')?.focus();
  });
  about?.addEventListener('submit', async event => {
    const form = event.target.closest('[data-list-rename]');
    if (!form) return;
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    const status = form.querySelector('[role="status"]');
    submit.disabled = true;
    status.textContent = 'Sparar …';
    try {
      const saved = await call('rename_shopping_list', { new_title: form.elements.title.value });
      shopping.renamed(saved.title);
      renaming = false;
      render();
      showNotice(saved.title ? `Listan heter nu ${saved.title}.` : 'Listan har inget namn längre.');
      about.querySelector('[data-shopping-rename]')?.focus();
    } catch (error) {
      status.textContent = error.message;
      submit.disabled = false;
    }
  });
  document.addEventListener('restfest:shopping-lists', render);
  document.addEventListener('restfest:account', render);
  render();
  // Someone may have shared a list since the last visit.
  if (signedIn()) shopping.refreshLists();
}
