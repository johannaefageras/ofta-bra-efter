// A signed-in visitor's shopping lists on inkopslista.html (supabase/migrations/…_shared_shopping_lists.sql,
// …_several_shopping_lists.sql, …_shopping_list_icons.sql and …_shopping_list_descriptions.sql): which
// list is open, what its owner wrote about it, whose it is and what the visitor may do with it; making,
// naming, describing, picking an icon for and deleting lists of their own; and
// for each of those, who is on it and the invitation links. Opening, syncing and losing a list is
// js/shopping-account.js; the list itself is app.js's. Nothing here without accounts or signed out: the
// guest list is the only one then.
import { defaultListIcon, listIcon, listIconImage, listIcons } from './list-icons.js';

const account = window.restfestAccount;
const shopping = window.restfestShopping;
const $ = selector => document.querySelector(selector);
const picker = $('[data-shopping-list-picker]');
const notice = $('[data-shopping-list-notice]');
const about = $('[data-shopping-list-about]');
const title = $('#shopping-panel-title');
const description = $('[data-shopping-list-description]');
const members = $('[data-shopping-sharing]');
const confirmer = $('[data-shopping-confirm]');
const editor = $('[data-shopping-list-dialog]');
const roles = { editor: 'Kan redigera', viewer: 'Kan läsa' };
// The database's hints (create_shopping_invitation and the rest), in Swedish.
const problems = {
  members_full: 'Listan har redan 20 personer. Ta bort någon innan du bjuder in fler.',
  invitations_full: '20 inbjudningar väntar redan. Återkalla någon av dem först.',
  invitations_daily: 'Du har skapat många inbjudningar i dag. Försök igen i morgon.',
  title_long: 'Namnet får vara högst 80 tecken.',
  title_empty: 'Ge listan ett namn.',
  lists_full: 'Du har redan 20 listor. Ta bort någon innan du gör en ny.',
  main_list: 'Din första lista kan inte tas bort.',
  no_access: 'Listan finns inte längre.',
  icon_unknown: 'Välj en av ikonerna.',
  description_long: 'Beskrivningen får vara högst 300 tecken.',
};
// A shared list by the name its owner gave it, else by its owner: "Stugan", "Annas lista".
const listName = shared => shared?.title || (shared?.owner ? `${shared.owner}s lista` : 'Delad lista');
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

// The open list when it is the visitor's own: the main list (id null) or another they made.
function ownedOpen(lists) {
  const owned = lists.open ?? lists.own;
  if (lists.open && lists.open.role !== 'owner') return null;
  return { id: lists.open?.id ?? null, title: owned?.title ?? null, icon: listIcon(owned?.icon),
    description: owned?.description ?? null, members: Number(owned?.members ?? 0) };
}
// A list of the visitor's own by name, in messages and headings.
const ownName = owned => owned.title || (owned.id ? 'listan' : 'din lista');

// The row of lists above the panel: the main list, the visitor's others and other people's, each with
// its icon, when there is more than one, and a button for a new list.
function renderPicker(lists) {
  picker.hidden = !signedIn();
  if (picker.hidden) { picker.replaceChildren(); delete picker.dataset.shown; return; }
  const choices = [{ id: null, label: lists.own?.title || 'Din lista', icon: listIcon(lists.own?.icon) },
    ...lists.extra.map(made => ({ id: made.id, label: made.title || 'Namnlös lista', icon: listIcon(made.icon) })),
    ...lists.shared.map(shared => ({ id: shared.id, label: listName(shared), icon: listIcon(shared.icon) }))];
  const open = lists.open?.id ?? null;
  // Every sync renders the page: the row is made again only when something in it has changed, so its
  // icons don't flicker.
  const shown = JSON.stringify([choices, open]);
  if (picker.dataset.shown === shown) return;
  picker.dataset.shown = shown;
  const focused = document.activeElement?.closest?.('[data-shopping-list-choice], [data-shopping-list-new]');
  const buttons = choices.length < 2 ? [] : choices.map(choice => {
    const button = element('button', { type: 'button', className: 'food-filter shopping-list-choice' }, listIconImage(choice.icon, 24), choice.label);
    button.dataset.shoppingListChoice = choice.id ?? '';
    button.setAttribute('aria-pressed', String(choice.id === open));
    return button;
  });
  const add = element('button', { type: 'button', className: 'food-filter shopping-list-new' }, icon('plus'), 'Ny lista');
  add.dataset.shoppingListNew = '';
  add.setAttribute('aria-haspopup', 'dialog');
  picker.replaceChildren(...buttons, add);
  if (!focused) return;
  if ('shoppingListNew' in focused.dataset) add.focus();
  else (picker.querySelector(`[data-shopping-list-choice="${CSS.escape(focused.dataset.shoppingListChoice)}"]`) ?? add).focus();
}

// The line under the panel's title, with what the visitor can do with this list.
function renderAbout(lists) {
  if (!about) return;
  about.hidden = !signedIn();
  if (about.hidden) { about.replaceChildren(); return; }
  const open = lists.open;
  const owned = ownedOpen(lists);
  let text;
  let buttons;
  if (owned) {
    const count = owned.members;
    text = count ? `Du delar listan med ${people(count)}.` : 'Bara du ser den här listan.';
    const edit = element('button', { type: 'button', className: 'text-button' }, 'Ändra ', icon('pen-to-square'));
    edit.dataset.shoppingEdit = '';
    edit.setAttribute('aria-haspopup', 'dialog');
    const invite = element('button', { type: 'button', className: 'text-button' }, count ? 'Hantera delning ' : 'Bjud in ', icon('user-plus'));
    invite.dataset.shoppingInvite = '';
    invite.setAttribute('aria-haspopup', 'dialog');
    buttons = [edit, invite];
    if (owned.id) {
      const remove = element('button', { type: 'button', className: 'text-button' }, 'Ta bort listan');
      remove.dataset.shoppingDelete = owned.id;
      remove.setAttribute('aria-haspopup', 'dialog');
      buttons.push(remove);
    }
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

// The panel's title: the open list's name, and for a signed-in visitor its icon.
function renderTitle(lists) {
  if (!title) return;
  const name = lists.open ? listName(lists.open) : lists.own?.title || 'Din inköpslista';
  const shown = signedIn() ? listIcon(lists.open ? lists.open.icon : lists.own?.icon) : null;
  const image = title.querySelector('.list-icon');
  if (title.textContent === name && (image?.dataset.icon ?? null) === shown) return;
  if (!shown) { title.textContent = name; return; }
  const fresh = listIconImage(shown, 36);
  fresh.dataset.icon = shown;
  title.replaceChildren(fresh, name);
}

// Under the title, what the list's owner wrote about it, for everyone signed in on the list. Kept as
// they wrote it: its lines break where theirs did (account.css).
function renderDescription(lists) {
  if (!description) return;
  const written = signedIn() ? (lists.open ? lists.open.description : lists.own?.description) : null;
  const text = typeof written === 'string' ? written : '';
  if (description.textContent !== text) description.textContent = text;
  description.hidden = !text;
}

function render() {
  const lists = shopping?.lists?.() ?? { own: null, extra: [], shared: [], open: null };
  renderTitle(lists);
  renderDescription(lists);
  renderPicker(lists);
  renderAbout(lists);
  const message = shopping?.takeNotice?.();
  if (message !== undefined && message !== null) showNotice(message);
}

// Asks before leaving or deleting a list, or removing someone. `after` runs once the dialog has closed after a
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

// The owner's sharing dialog for the list open when it opened: a link for one person at a time, then
// everyone on the list in one column, the owner first and invitations still waiting last.
const sharing = members && (() => {
  const form = members.querySelector('[data-invite-form]');
  const ticket = members.querySelector('[data-invite-result]');
  const link = members.querySelector('[data-invite-link]');
  const linkAbout = members.querySelector('[data-invite-about]');
  const copy = members.querySelector('[data-invite-copy]');
  const send = members.querySelector('[data-invite-send]');
  const again = members.querySelector('[data-invite-again]');
  const status = members.querySelector('[data-members-status]');
  const people = members.querySelector('[data-members-list]');
  let generation = 0;
  // The list being shared: {id, title}, the main list with id null.
  let target = { id: null, title: null };
  // Which list a call is about. Without one the functions mean the main list.
  const forList = (args = {}) => target.id ? { list: target.id, ...args } : args;
  const date = value => new Date(value).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' });
  const can = role => role === 'editor' ? 'kan redigera' : 'kan läsa';
  // Where focus goes after an action in the list: the start of whatever the top of the dialog shows.
  const start = () => form.hidden ? copy : form.querySelector('input[name="role"]:checked');

  function roleSelect(member) {
    const select = element('select', { className: 'shopping-person-role' },
      ...Object.entries(roles).map(([value, label]) => element('option', { value, selected: value === member.role }, label)));
    select.setAttribute('aria-label', `Vad ${member.name ?? 'personen'} får göra`);
    select.dataset.memberRole = member.id;
    return element('span', { className: 'shopping-person-role-wrap' }, select, icon('chevron-down'));
  }
  // A row: who, and their controls kept together so a narrow screen wraps them as one.
  function person(name, detail, ...controls) {
    const who = element('span', { className: 'shopping-person-who' }, element('span', { className: 'shopping-person-name' }, ...name), detail);
    return element('li', { className: 'shopping-person' }, who,
      ...(controls.length ? [element('span', { className: 'shopping-person-controls' }, ...controls)] : []));
  }
  function show(data) {
    members.querySelector('[data-members-count]').textContent = data.members.length + 1;
    const rows = [person(['Du'], element('span', { className: 'meta' }, 'Äger listan'))];
    for (const member of data.members) {
      const remove = element('button', { type: 'button', className: 'text-button' }, 'Ta bort');
      remove.dataset.memberRemove = member.id;
      remove.dataset.memberName = member.name ?? '';
      remove.setAttribute('aria-label', `Ta bort ${member.name ?? 'personen'} från listan`);
      remove.setAttribute('aria-haspopup', 'dialog');
      rows.push(person([member.name ?? 'Utan namn'], '', roleSelect(member), remove));
    }
    for (const invitation of data.invitations) {
      const cancel = element('button', { type: 'button', className: 'text-button' }, 'Återkalla');
      cancel.dataset.invitationCancel = invitation.id;
      cancel.setAttribute('aria-label', `Återkalla inbjudan till någon som ${can(invitation.role)}, giltig till och med ${date(invitation.expires_at)}`);
      rows.push(person(['Inbjudan ', element('span', { className: 'mini-badge' }, 'Väntar')],
        element('span', { className: 'meta' }, `${roles[invitation.role]}, till och med ${date(invitation.expires_at)}`), cancel));
    }
    people.replaceChildren(...rows);
  }
  async function load(current = generation) {
    const data = await call('shopping_list_sharing', forList());
    if (current === generation && members.open) show(data);
  }
  function reset() {
    form.hidden = false;
    ticket.hidden = true;
    again.hidden = true;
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
      const invitation = await call('create_shopping_invitation', forList({ access: form.elements.role.value }));
      if (current !== generation) return;
      const url = new URL(assetUrl('inbjudan/'), location.href);
      url.hash = invitation.code;
      link.value = url.href;
      linkAbout.textContent = `Den fungerar för en person till och med ${date(invitation.expires_at)}. Den personen ${can(invitation.role)} listan.`;
      form.hidden = true;
      ticket.hidden = false;
      again.hidden = false;
      send.hidden = typeof navigator.share !== 'function';
      status.textContent = '';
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
      copy.textContent = 'Kopierad';
      status.textContent = 'Klistra in länken i ett meddelande till den du bjuder in.';
    } catch {
      link.focus(); link.select();
      status.textContent = 'Kopiera den markerade länken och klistra in den i ett meddelande.';
    }
  });
  link.addEventListener('click', () => link.select());
  send.addEventListener('click', async () => {
    const title = target.title;
    try { await navigator.share({ title: title || 'Inköpslista', text: `Här är en inbjudan till ${title ? `min inköpslista ${title}` : 'min inköpslista'}.`, url: link.value }); }
    catch (error) { if (error.name !== 'AbortError') status.textContent = 'Du kan dela genom att kopiera länken i stället.'; }
  });
  again.addEventListener('click', () => {
    reset();
    status.textContent = '';
    start().focus();
  });
  members.addEventListener('change', async event => {
    const select = event.target.closest('[data-member-role]');
    if (!select) return;
    const current = generation;
    select.disabled = true;
    try {
      await call('set_shopping_member_role', forList({ member: select.dataset.memberRole, access: select.value }));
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
        start().focus();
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
          await call('remove_shopping_member', forList({ member: remove.dataset.memberRemove }));
          status.textContent = `${name} är borttagen från listan.`;
          await load(current);
          shopping.refreshLists();
        },
        after: () => start().focus(),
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
    async open(owned) {
      generation++;
      reset();
      target = { id: owned.id, title: owned.title };
      members.querySelector('[data-members-title]').textContent = owned.title ? `Dela ${owned.title}.` : 'Dela din lista.';
      status.textContent = '';
      show({ members: [], invitations: [] });
      members.showModal();
      start().focus();
      try {
        await load();
      } catch (error) {
        status.textContent = error.message;
      }
    },
  };
})();

// The dialog for a list of the visitor's own: a new one, or the open one to change. It has the name, a
// description and the 25 icons, which are made, and fetched, the first time it opens. A list other than
// the main one needs a name; the description may be left empty.
const listDialog = editor && (() => {
  const form = editor.querySelector('[data-list-form]');
  const heading = editor.querySelector('[data-list-dialog-title]');
  const intro = editor.querySelector('[data-list-dialog-intro]');
  const icons = editor.querySelector('[data-list-icons]');
  const error = editor.querySelector('[data-list-error]');
  const submit = form.querySelector('[type="submit"]');
  // The list being changed, or null for a new one.
  let changing = null;
  function iconChoices() {
    if (icons.querySelector('input')) return;
    icons.append(element('div', { className: 'list-icon-grid' }, ...listIcons.map(({ name, label }) =>
      element('label', { className: 'list-icon-choice', title: label },
        element('input', { type: 'radio', name: 'icon', value: name, className: 'sr-only' }),
        listIconImage(name, 40), element('span', { className: 'sr-only' }, label)))));
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    error.hidden = true;
    const look = { title: form.elements.title.value, icon: form.elements.icon.value || defaultListIcon,
      description: form.elements.description.value };
    const target = changing;
    try {
      if (!target) {
        const made = await call('create_shopping_list', look);
        shopping.created(made);
        editor.close();
        render();
        showNotice(`Listan ${made.title} är skapad.`);
        document.querySelector('[data-shopping-page-list] [data-shopping-add] [name="text"]')?.focus();
        return;
      }
      const saved = await call('edit_shopping_list', { list: target.id, ...look });
      shopping.edited(target.id, saved);
      editor.close();
      render();
      const described = saved.description ?? null;
      showNotice(saved.title !== target.title ? (saved.title ? `Listan heter nu ${saved.title}.` : 'Listan har inget namn längre.')
        : saved.icon !== target.icon ? 'Listan har fått en ny ikon.'
          : described !== target.description ? (described ? 'Beskrivningen är sparad.' : 'Listan har ingen beskrivning längre.')
            : '');
      about?.querySelector('[data-shopping-edit]')?.focus();
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  editor.querySelector('[data-list-cancel]').addEventListener('click', () => editor.close());
  return {
    // A new list without `owned`; else the visitor's own list as ownedOpen() gives it.
    open(owned = null) {
      changing = owned;
      iconChoices();
      form.reset();
      error.hidden = true;
      heading.textContent = owned ? 'Ändra listan' : 'Ny lista';
      intro.textContent = !owned ? 'Till exempel en för stugan, en för en fest eller en per butik. Du kan dela den med andra när den är skapad.'
        : owned.id ? 'Alla som är med i listan ser namnet, beskrivningen och ikonen.'
          : 'Alla som är med i listan ser namnet, beskrivningen och ikonen. Lämna namnet tomt för att ta bort det.';
      form.elements.title.value = owned?.title ?? '';
      form.elements.description.value = owned?.description ?? '';
      form.elements.title.required = !owned || Boolean(owned.id);
      form.elements.icon.value = owned?.icon ?? defaultListIcon;
      submit.textContent = owned ? 'Spara' : 'Skapa listan';
      editor.showModal();
      form.elements.title.focus();
    },
  };
})();

// Asks before deleting one of the visitor's lists other than the main one. The people on it are
// counted afresh first: the index on this device may not have seen someone join.
async function deleteList(owned) {
  await shopping.refreshLists();
  const fresh = ownedOpen(shopping.lists());
  if (fresh?.id !== owned.id) return;
  const name = ownName(fresh);
  ask({
    heading: `Ta bort ${name}?`,
    text: fresh.members
      ? `Listan och allt på den försvinner, också för ${fresh.members === 1 ? 'den' : `de ${fresh.members}`} du delar den med. Det går inte att ångra.`
      : 'Listan och allt på den försvinner. Det går inte att ångra.',
    ok: 'Ta bort listan',
    async action() {
      await call('delete_shopping_list', { list: fresh.id });
      shopping.left(fresh.id);
      showNotice(`${name} är borttagen.`);
      render();
    },
    after: () => (picker.querySelector('[aria-pressed="true"]') ?? picker.querySelector('[data-shopping-list-new]'))?.focus(),
  });
}

if (account && shopping && picker) {
  picker.addEventListener('click', event => {
    if (event.target.closest('[data-shopping-list-new]')) {
      showNotice('');
      listDialog?.open();
      return;
    }
    const button = event.target.closest('[data-shopping-list-choice]');
    if (!button) return;
    showNotice('');
    shopping.choose(button.dataset.shoppingListChoice || null);
    render();
  });
  about?.addEventListener('click', event => {
    const owned = ownedOpen(shopping.lists());
    if (event.target.closest('[data-shopping-edit]') && owned) {
      showNotice('');
      listDialog?.open(owned);
      return;
    }
    if (event.target.closest('[data-shopping-invite]') && owned) {
      sharing.open(owned);
      return;
    }
    const remove = event.target.closest('[data-shopping-delete]');
    if (remove && owned?.id === remove.dataset.shoppingDelete) {
      deleteList(owned);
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
  document.addEventListener('restfest:shopping-lists', render);
  document.addEventListener('restfest:account', render);
  render();
  // Someone may have shared a list since the last visit.
  if (signedIn()) shopping.refreshLists();
}
