// logga-in.html and nytt-losenord.html: signing in, creating an account, signing in with a code sent
// by text, asking for and choosing a new password (README.md, "Supabase and AI features"). A module,
// after account.js, which gives it the Supabase client (window.restfestAccount) and the plain
// scripts' globals ($, assetUrl).
//
// A link in a mail, and the way back from Google, lead here with the sign-in in the address; the
// client reads it when it starts. After signing in the visitor goes to ?till=<path> when that is a
// path within the site, otherwise to the recipe book.

import { busy, checked, emailValue, problem, show } from "./account-forms.js";
import {
  authErrorText,
  passwordProblem,
  phoneDisplay,
  phoneNumber,
  safeReturnPath,
} from "./account-helpers.js";

const account = window.restfestAccount;
const siteName = document.querySelector(
  'meta[name="application-name"]',
)?.content;
const main = $("#main");
const params = new URLSearchParams(location.search);
const returnPath = safeReturnPath(params.get("till"), location.origin);

let finishing = false;
async function finish(destination) {
  if (finishing) return;
  finishing = true;
  await account.signedInNow();
  location.replace(destination);
}

// An error Supabase sent along instead of a sign-in, e.g. a link that has already been used. It comes
// after the # or the ?, depending on the kind of link.
function addressError() {
  for (const source of [location.hash.slice(1), location.search.slice(1)]) {
    const values = new URLSearchParams(source);
    if (values.get("error") || values.get("error_code"))
      return { code: values.get("error_code") ?? values.get("error") };
  }
  return null;
}

async function loginPage() {
  const title = $("[data-auth-title]");
  const mainBox = $("[data-auth-main]");
  // Errors from Google and from a link the visitor arrived by show with the buttons; the e-mail
  // form has its own.
  const errorBox = $("[data-auth-error]");
  const emailPart = $("[data-email-part]");
  const form = $("[data-auth-form]");
  const emailError = $("[data-email-error]");
  const submit = $("[data-auth-submit]");
  // Not form.name: that is the form's own name.
  const nameInput = form.elements.namedItem("name");
  const resetForm = $("[data-reset-form]");
  const sentBox = $("[data-auth-sent]");
  const phoneForm = $("[data-phone-form]");
  const codeForm = $("[data-code-form]");
  const parts = [mainBox, emailPart, resetForm, sentBox, phoneForm, codeForm];
  const destination = returnPath
    ? location.origin + returnPath
    : assetUrl("receptbok.html");
  // Where mail links and Google send the visitor back: this page, keeping the way onward.
  const backHere =
    assetUrl("logga-in.html") +
    (returnPath ? `?till=${encodeURIComponent(returnPath)}` : "");
  let mode = "logga";

  // The title names what is on show: the part's own data-title for the e-mail and text-message
  // parts, "Glömt lösenordet?" and "Kolla din mejl.", else the mode's.
  function label() {
    const part = parts.slice(1).find((element) => !element.hidden);
    title.textContent =
      part?.dataset.title ?? (mode === "skapa" ? "Skapa konto." : "Logga in.");
  }

  function setMode(next, { address = true } = {}) {
    mode = next;
    const creating = mode === "skapa";
    main.querySelectorAll("[data-only]").forEach((element) => {
      element.hidden = element.dataset.only !== mode;
    });
    submit.textContent = creating ? "Skapa konto" : "Logga in";
    emailPart.dataset.title = creating
      ? "Skapa konto med e-post."
      : "Logga in med e-post.";
    phoneForm.dataset.title = creating
      ? "Skapa konto med mobilen."
      : "Logga in med mobilen.";
    label();
    document.title = [creating ? "Skapa konto" : "Logga in", siteName]
      .filter(Boolean)
      .join(" · ");
    form.password.autocomplete = creating ? "new-password" : "current-password";
    show(errorBox, "");
    show(emailError, "");
    if (address) {
      const url = new URL(location.href);
      if (creating) url.searchParams.set("lage", "skapa");
      else url.searchParams.delete("lage");
      history.replaceState(null, "", url);
    }
  }

  function showPart(part) {
    parts.forEach((element) => (element.hidden = element !== part));
    label();
    (part.querySelector("input") ?? part.querySelector("button"))?.focus();
  }

  // The e-mail part, with the first field to fill in focused: the name when creating an account,
  // else the address, or the password when the address is already there.
  function showEmail() {
    showPart(emailPart);
    const field =
      mode === "skapa"
        ? nameInput
        : form.email.value
          ? form.password
          : form.email;
    field.focus();
  }

  // The box with "Skicka igen": after signing up, and when signing in before confirming.
  function showSent(address, text) {
    $("[data-sent-text]").textContent = text;
    show($("[data-sent-error]"), "");
    sentBox.dataset.email = address;
    showPart(sentBox);
  }

  setMode(params.get("lage") === "skapa" ? "skapa" : "logga", {
    address: false,
  });

  main.addEventListener("click", (event) => {
    const link = event.target.closest("[data-mode]");
    if (!link) return;
    event.preventDefault();
    setMode(link.dataset.mode);
    // The link just clicked is hidden now, so focus moves on: to the e-mail form's first field, or
    // to the title, which names the mode.
    if (!emailPart.hidden) showEmail();
    else $("#auth-title").focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = { email: form.email, password: form.password };
    busy(
      form,
      emailError,
      async () => {
        const address = emailValue(form.email);
        const password = form.password.value;
        const client = await account.client();
        if (mode === "logga") {
          if (!password) throw problem("Skriv ditt lösenord.", form.password);
          const { error } = await client.auth.signInWithPassword({
            email: address,
            password,
          });
          // The link in the first mail may be lost or too old by now: offer a new one.
          if (error?.code === "email_not_confirmed") {
            showSent(
              address,
              `Du behöver bekräfta e-postadressen innan du kan logga in. Vi skickade en länk till ${address} när kontot skapades.`,
            );
            return;
          }
          if (error) throw error;
          await finish(destination);
          return;
        }
        const short = passwordProblem(password);
        if (short) throw problem(short, form.password);
        const data = checked(
          await client.auth.signUp({
            email: address,
            password,
            options: {
              data: { display_name: nameInput.value.trim().slice(0, 80) },
              emailRedirectTo: backHere,
            },
          }),
        );
        // Without mail confirmation the account works at once.
        if (data.session) {
          await finish(destination);
          return;
        }
        // For an address that already has an account, Supabase answers as if a new one was made, but
        // with no sign-in methods, and sends no mail. Say so instead of leaving the visitor waiting.
        if (data.user && (data.user.identities ?? []).length === 0)
          throw { code: "user_already_exists" };
        showSent(
          address,
          `Vi har skickat en länk till ${address}. Klicka på den för att börja använda kontot.`,
        );
      },
      fields,
    );
  });

  $("[data-google]").addEventListener("click", () => {
    busy(mainBox, errorBox, async () => {
      const client = await account.client();
      checked(
        await client.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: backHere },
        }),
      );
    });
  });

  $("[data-email-open]").addEventListener("click", () => {
    show(emailError, "");
    showEmail();
  });
  $("[data-email-back]").addEventListener("click", () => showPart(mainBox));

  // Sign-in by text message. Supabase makes an account for a number it doesn't know, with the name
  // from "Skapa konto" when there is one; a number added on konto.html signs in to that account.
  const phoneInput = phoneForm.elements.namedItem("phone");
  const phoneName = phoneForm.elements.namedItem("name");
  const codeInput = codeForm.elements.namedItem("code");

  async function sendCode(phone) {
    const client = await account.client();
    const name = mode === "skapa" ? phoneName.value.trim().slice(0, 80) : "";
    checked(
      await client.auth.signInWithOtp({
        phone,
        options: name ? { data: { display_name: name } } : {},
      }),
    );
  }

  $("[data-phone-open]").addEventListener("click", () => {
    phoneName.value ||= nameInput.value;
    show($("[data-phone-error]"), "");
    showPart(phoneForm);
    phoneInput.focus();
  });
  $("[data-phone-back]").addEventListener("click", () => showPart(mainBox));

  phoneForm.addEventListener("submit", (event) => {
    event.preventDefault();
    busy(
      phoneForm,
      $("[data-phone-error]"),
      async () => {
        const phone = phoneNumber(phoneInput.value);
        if (!phone)
          throw problem(
            phoneInput.value.trim()
              ? "Skriv Ett svenskt mobilnummer, t.ex. 070-123 45 67."
              : "Skriv ditt mobilnummer.",
            phoneInput,
          );
        await sendCode(phone);
        codeForm.dataset.phone = phone;
        $("[data-code-text]").textContent =
          `Vi har skickat en kod till ${phoneDisplay(phone)}. Skriv den här.`;
        codeInput.value = "";
        show($("[data-code-error]"), "");
        showPart(codeForm);
      },
      { phone: phoneInput },
    );
  });

  codeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    busy(
      codeForm,
      $("[data-code-error]"),
      async () => {
        const token = codeInput.value.replace(/\s/g, "");
        if (!/^\d{4,10}$/.test(token))
          throw problem("Skriv koden från sms:et.", codeInput);
        const client = await account.client();
        const { error } = await client.auth.verifyOtp({
          phone: codeForm.dataset.phone,
          token,
          type: "sms",
        });
        // Supabase gives the same answer for a wrong code and an old one.
        if (error?.code === "otp_expired")
          throw problem(
            "Koden stämmer inte, eller har slutat gälla. Prova igen, eller skicka en ny kod.",
            codeInput,
          );
        if (error) throw error;
        await finish(destination);
      },
      { code: codeInput },
    );
  });

  $("[data-code-resend]").addEventListener("click", () => {
    busy(codeForm, $("[data-code-error]"), async () => {
      await sendCode(codeForm.dataset.phone);
      showToast("Vi har skickat en ny kod.");
      codeInput.focus();
    });
  });
  $("[data-code-back]").addEventListener("click", () => {
    showPart(phoneForm);
    phoneInput.focus();
  });

  $("[data-resend]").addEventListener("click", () => {
    const errors = $("[data-sent-error]");
    busy(sentBox, errors, async () => {
      const client = await account.client();
      checked(
        await client.auth.resend({
          type: "signup",
          email: sentBox.dataset.email,
          options: { emailRedirectTo: backHere },
        }),
      );
      showToast("Vi har skickat länken igen.");
    });
  });

  $("[data-forgot]").addEventListener("click", () => {
    resetForm.email.value = form.email.value;
    show($("[data-reset-status]"), "");
    showPart(resetForm);
  });
  $("[data-reset-back]").addEventListener("click", showEmail);
  // Back from "Kolla din mejl", e.g. after confirming on another device: sign in with the same address.
  $("[data-sent-back]").addEventListener("click", () => {
    setMode("logga");
    form.email.value = sentBox.dataset.email ?? "";
    form.password.value = "";
    showEmail();
  });

  resetForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const status = $("[data-reset-status]");
    show(status, "");
    busy(
      resetForm,
      $("[data-reset-error]"),
      async () => {
        const address = emailValue(resetForm.email);
        const client = await account.client();
        checked(
          await client.auth.resetPasswordForEmail(address, {
            redirectTo: assetUrl("nytt-losenord.html"),
          }),
        );
        // The same answer whether or not the address has an account.
        show(
          status,
          "Om det finns ett konto med den adressen har vi skickat en länk. Kolla din mejl.",
        );
      },
      { email: resetForm.email },
    );
  });

  // Arriving from a mail link or from Google, or already signed in. (A code from a text signs in on
  // this page, and the SIGNED_IN below takes the visitor on.)
  const arrivalError = addressError();
  try {
    const client = await account.client();
    client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session) finish(destination);
    });
    const { data } = await client.auth.getSession();
    if (data.session) {
      await finish(destination);
      return;
    }
  } catch (error) {
    if (!arrivalError) show(errorBox, authErrorText(error));
  }
  if (arrivalError) show(errorBox, authErrorText(arrivalError));
}

async function passwordPage() {
  const wait = $("[data-password-wait]");
  const form = $("[data-password-form]");
  const expired = $("[data-password-expired]");
  const errorBox = $("[data-password-error]");

  let session = null;
  try {
    const client = await account.client();
    session = (await client.auth.getSession()).data.session;
  } catch (error) {
    wait.textContent = authErrorText(error);
    return;
  }
  wait.hidden = true;
  if (!session) {
    expired.hidden = false;
    return;
  }
  form.hidden = false;
  form.password.focus();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    busy(
      form,
      errorBox,
      async () => {
        const short = passwordProblem(form.password.value);
        if (short) throw problem(short, form.password);
        const client = await account.client();
        checked(
          await client.auth.updateUser({ password: form.password.value }),
        );
        await finish(assetUrl("receptbok.html"));
      },
      { password: form.password },
    );
  });
}

if (account) {
  if (main.dataset.authPage === "login") loginPage();
  else if (main.dataset.authPage === "password") passwordPage();
}
