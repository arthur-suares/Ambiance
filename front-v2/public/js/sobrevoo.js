const flight = document.querySelector(".flight");
const stage = flight.querySelector(".flight-stage");
const shots = [...flight.querySelectorAll(".flight-shot")];
const mist = flight.querySelector(".flight-mist");
const motion = matchMedia("(prefers-reduced-motion: no-preference)");
const clamp = value => Math.max(0, Math.min(1, value));
const smooth = value => value * value * (3 - 2 * value);
let frame = 0;
let nearby = false;

function draw() {
    frame = 0;
    const bounds = flight.getBoundingClientRect();
    const height = stage.offsetHeight;
    const progress = clamp(-bounds.top / Math.max(1, bounds.height - height));
    const arrival = smooth(clamp(1 - bounds.top / height));
    stage.style.setProperty("--arrival", arrival);
    stage.style.setProperty("--entry-offset", -Math.max(0, bounds.top) + "px");
    stage.classList.toggle("is-entering", bounds.top > 0);
    document.body.classList.toggle("flight-covers-globe", bounds.top <= 0 && bounds.bottom >= window.innerHeight);
    const globeZoom = bounds.top > 0 ? 1 + arrival * .45 : 1;
    document.body.style.setProperty("--flight-globe-scale", globeZoom);
    stage.style.setProperty("--progress", progress);
    const position = progress * (shots.length - 1);
    shots.forEach((shot, index) => {
        // Overlap the incoming photo over the opaque outgoing photo to avoid a dark flash.
        const local = position - index;
        const alpha = index === 0 ? 1 : smooth(clamp((local + .74) / .48));
        shot.style.opacity = alpha;
        if (shot.dataset.scene) {
            const presence = smooth(clamp((.5 - Math.abs(local)) / .19));
            shot.style.setProperty("--presence", presence);
            shot.style.setProperty("--pan", (local * (shot.dataset.scene === "porto" ? 2.4 : -1.8)) + "%");
        }
        shot.style.setProperty("--depth", (18 + clamp((local + 1) / 2) * 175) + "px");
        shot.style.setProperty("--tilt", ((1 - clamp(local + .5)) * 1.6) + "deg");
        const caption = shot.querySelector("figcaption");
        caption.style.opacity = smooth(clamp((.53 - Math.abs(local)) / .22));
        caption.style.transform = "translateY(" + Math.max(-18, Math.min(18, -local * 34)) + "px)";
    });
    flight.dispatchEvent(new CustomEvent("flight-position", { detail: position }));
    const crossing = Math.sin(Math.PI * position) ** 2;
    mist.style.opacity = (.06 + crossing * .52) * (1 - clamp(position - 2));
    mist.style.transform = "translate3d(" + (progress * 16 - 6) + "%," + (progress * 39) + "%,0) scale(" + (1 + progress * .35) + ")";
}

function schedule() {
    if (motion.matches && nearby && !frame) frame = requestAnimationFrame(draw);
}

function configure() {
    flight.classList.toggle("is-moving", motion.matches);
    if (motion.matches) schedule();
    else {
        document.body.classList.remove("flight-covers-globe");
        document.body.style.removeProperty("--flight-globe-scale");
        cancelAnimationFrame(frame);
        frame = 0;
        for (const shot of shots) {
            shot.removeAttribute("style");
            shot.querySelector("figcaption").removeAttribute("style");
        }
    }
}

new IntersectionObserver(([entry]) => {
    nearby = entry.isIntersecting;
    if (!nearby) document.body.classList.remove("flight-covers-globe");
    schedule();
}, { rootMargin: "100% 0px" }).observe(flight);
window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("resize", schedule);
motion.addEventListener("change", configure);
configure();

// Load the shared 3D stage only when the visitor approaches the story.
let actorsRequested = false;
const preloadActors = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting || !motion.matches) return;
    if (actorsRequested) return;
    actorsRequested = true;
    import("./sobrevoo-atores.js").then(module => module.startActors(flight, motion)).catch(() => {
        // The photographic cutouts remain visible if WebGL or its module is unavailable.
    });
    preloadActors.disconnect();
}, { rootMargin: "80% 0px" });
preloadActors.observe(flight);
motion.addEventListener("change", () => { if (motion.matches) preloadActors.observe(flight); });
