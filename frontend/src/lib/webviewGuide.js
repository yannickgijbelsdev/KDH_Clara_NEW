// What a developer (or Claude) needs to make a website ready for Clara Webview.

export const snippet = (site) => `<!-- Clara Webview -->
<script>document.documentElement.classList.add('clara-wait');setTimeout(function(){document.documentElement.classList.remove('clara-wait')},700)</script>
<style>.clara-wait [data-clara]{visibility:hidden}</style>
<script async src="${site.script_url}"></script>`;

export const EXAMPLES = `<h1 data-clara="home.title">Welcome</h1>
<div data-clara="home.intro" data-clara-type="rich"><p>Text with <b>bold</b> and links.</p></div>
<img data-clara="home.photo" src="/photo.jpg" alt="Our shop">
<a data-clara="home.button" href="/contact">Contact us</a>
<section data-clara="home.hero" data-clara-type="background" style="background-image:url(/hero.jpg)"></section>
<section data-clara="home.offer" data-clara-type="block" data-clara-label="Offer of the month">…</section>`;

export const frameSetting = (clara) => `FRAME_ANCESTORS=${clara}`;

export const instructions = (site, clara) => `Make this website (${site.url}) ready for Clara Webview, so that the customer can change texts, photos and links themselves.

1. Put this in the <head> of every page:

${snippet(site)}

2. Mark everything the customer may change with data-clara="page.name". Keep the current content in the code: it shows as long as nothing was changed, and when Clara can't be reached. Examples:

${EXAMPLES}

Rules:
- A key is unique per text and never changes afterwards (letters, digits, . _ : -). The same key in several places shows the same value everywhere.
- The kind is found by itself: img = photo, a = link, an element without other tags = text, with other tags = rich text, an element with marked elements inside = a part that can be hidden. Set data-clara-type (text, rich, image, background, link, block) when that is wrong.
- data-clara-label gives the customer a clear name, in their language.
- Only mark elements with fixed content, as deep as possible. Don't mark elements whose content the code changes itself (counters, lists from an API, forms).
- In React and the like: put data-clara on the element that holds only the text, without conditional children.
- A website that builds its pages on the server can read the published values from ${site.json_url} and use them as the content: values["home.title"]?.text ?? "Welcome". Fields: text, html, src, alt, href, hidden.

3. Let Clara show the website in a frame. On the Koodh VDC: set ${frameSetting(clara)} in the environment of the application and deploy. Elsewhere: Content-Security-Policy: frame-ancestors 'self' ${clara} and no X-Frame-Options. Without this, editing still works in a separate tab.
4. If the website has its own Content-Security-Policy, allow ${clara} in script-src and connect-src, and the address of the uploaded photos in img-src.`;
