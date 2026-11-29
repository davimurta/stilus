// Styles of the editors' login page. Scoped under `.stilus-login` with explicit values, so the
// host site's global CSS (resets, Tailwind preflight, typography) does not change the layout.
export const LOGIN_CLASS = "stilus-login";

export const LOGIN_STYLES = `
.stilus-login {
  box-sizing: border-box; min-height: 70vh; min-height: 70svh; margin: 0; padding: 48px 16px;
  display: grid; place-items: center; background: transparent;
  color: #1d1d1f; font: 400 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.stilus-login *, .stilus-login *::before, .stilus-login *::after { box-sizing: border-box; }
.stilus-login__card {
  width: 100%; max-width: 400px; margin: 0; padding: 32px;
  display: grid; gap: 20px;
  background: #fff; border: 1px solid #e6e4dc; border-radius: 16px;
  box-shadow: 0 1px 2px rgba(29, 29, 31, 0.04), 0 12px 32px rgba(29, 29, 31, 0.08);
}
.stilus-login__brand { display: flex; align-items: center; gap: 10px; margin: 0; color: #2f5d50; }
.stilus-login__mark {
  display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px;
  background: #2f5d50; color: #fff;
}
.stilus-login__mark svg { display: block; width: 20px; height: 20px; }
.stilus-login__name { font-size: 17px; font-weight: 700; letter-spacing: -0.01em; color: #1d1d1f; }
.stilus-login__head { display: grid; gap: 4px; }
.stilus-login__title {
  margin: 0; padding: 0; font-size: 22px; line-height: 1.25; font-weight: 650;
  letter-spacing: -0.015em; color: #1d1d1f; text-transform: none;
}
.stilus-login__subtitle { margin: 0; font-size: 14px; color: #5f6368; }
.stilus-login__field { display: grid; gap: 6px; margin: 0; font-size: 14px; font-weight: 550; color: #1d1d1f; }
.stilus-login__input {
  width: 100%; height: 44px; margin: 0; padding: 0 12px;
  font-family: inherit; font-size: 15px; font-weight: 400; line-height: 1.2; color: #1d1d1f;
  background: #fff; border: 1px solid #d6d4cb; border-radius: 10px; outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.stilus-login__input:hover { border-color: #b9b7ad; }
.stilus-login__input:focus { border-color: #2f5d50; box-shadow: 0 0 0 3px rgba(47, 93, 80, 0.18); }
.stilus-login__alert {
  display: flex; gap: 8px; align-items: flex-start; margin: 0; padding: 10px 12px;
  font-size: 14px; color: #8c1d18; background: #fdecea; border: 1px solid #f5c2bd; border-radius: 10px;
}
.stilus-login__button {
  width: 100%; height: 44px; margin: 4px 0 0; padding: 0 16px;
  font-family: inherit; font-size: 15px; font-weight: 600; line-height: 1.2; color: #fff;
  background: #2f5d50; border: 0; border-radius: 10px; cursor: pointer;
  transition: background-color 120ms ease;
}
.stilus-login__button:hover { background: #264c41; }
.stilus-login__button:focus-visible { outline: 3px solid rgba(47, 93, 80, 0.35); outline-offset: 2px; }
.stilus-login__button:disabled { opacity: 0.7; cursor: progress; }
.stilus-login__links { margin: 0; font-size: 14px; text-align: center; }
.stilus-login__link { color: #2f5d50; text-decoration: underline; text-underline-offset: 2px; }
.stilus-login__link:hover { color: #264c41; }
.stilus-login__footer { margin: 0; font-size: 12px; text-align: center; color: #8a8d91; }
`;
