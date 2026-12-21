// The landing page's Liveview section: which of two things it shows.
//   the real server's world   live, or a copy of it while the live places are taken (public/js/home/homelivedemo.js), once
//                             there's a copy to show and its mod can do it (GET /api/site/demo, src/live/demo.js)
//   the made-up one           until then, or where the real one can't be shown: homelive.js, with homeexample.js's players
// home.js loads this when the section comes near and hands over what the page around it already has.
export async function mount(home) {
  const { L } = home;
  const real = await fetch('/api/site/demo').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const what = document.getElementById('live-what');
  if (real?.places?.length) {
    what.textContent = L('Below is {server}, one of the servers on mcstats.', { server: home.data.name });
    const { mountDemo } = await import('/js/home/homelivedemo.js');
    return mountDemo(home, real);
  }
  what.textContent = L('The little world below is made up, to try it out in.');
  const [{ mount: world }, { mountExample }] = await Promise.all([import('/js/home/homelive.js'), import('/js/home/homeexample.js')]);
  return mountExample(home, world);
}
