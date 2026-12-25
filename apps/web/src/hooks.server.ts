import type { Handle } from "@sveltejs/kit";

export const handle: Handle = async ({ event, resolve }) => {
  const cookieLang = event.cookies.get("dax_lang");
  const locale = cookieLang === "en" ? "en" : "id";
  event.locals.locale = locale;

  return resolve(event, {
    transformPageChunk: ({ html }) => html.replace("%lang%", locale)
  });
};
