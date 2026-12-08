/**
 * SMK Bina Bangsa DKV Arena Characters (12 Original Geometric Vector Avatars)
 * Connected to real Desain Komunikasi Visual creative roles (R-22, R-39, R-40).
 */
(function (global) {
  "use strict";

  const CHARACTERS = [
    {
      id: "raka-frame",
      name: "Raka Frame",
      role: "Sutradara Kamera",
      bg: "#FDE8E2",
      ring: "#C93B0B",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#FDE8E2"/>
        <circle cx="48" cy="54" r="22" fill="#F4C29F"/>
        <path d="M24 44c0-13 10-22 24-22s24 9 24 22H24z" fill="#1F2430"/>
        <rect x="21" y="38" width="54" height="7" rx="3.5" fill="#C93B0B"/>
        <rect x="31" y="49" width="14" height="10" rx="3" fill="#14171F"/>
        <rect x="51" y="49" width="14" height="10" rx="3" fill="#14171F"/>
        <rect x="45" y="52" width="6" height="3" fill="#14171F"/>
        <circle cx="38" cy="54" r="2.2" fill="#FFFFFF"/>
        <circle cx="58" cy="54" r="2.2" fill="#FFFFFF"/>
        <path d="M42 66c3.5 3 8.5 3 12 0" stroke="#14171F" stroke-width="2.8" stroke-linecap="round" fill="none"/>
        <rect x="64" y="64" width="16" height="12" rx="3" fill="#14171F"/>
        <circle cx="72" cy="70" r="3.5" fill="#FF7A45"/>
      `
    },
    {
      id: "nadia-vektor",
      name: "Nadia Vektor",
      role: "Ilustrator Bezier",
      bg: "#E3EEFF",
      ring: "#1849A9",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#E3EEFF"/>
        <path d="M23 50c0-16 11-26 25-26s25 10 25 26v22H23V50z" fill="#1E293B"/>
        <circle cx="48" cy="53" r="20" fill="#F6CCA9"/>
        <ellipse cx="48" cy="30" rx="22" ry="9" fill="#1849A9"/>
        <circle cx="48" cy="21" r="3.5" fill="#1849A9"/>
        <circle cx="40" cy="52" r="3" fill="#14171F"/>
        <circle cx="56" cy="52" r="3" fill="#14171F"/>
        <path d="M43 63c3 2.8 7 2.8 10 0" stroke="#14171F" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <path d="M68 62l10-4-4 14-8-4 2-6z" fill="#1849A9"/>
        <circle cx="71" cy="66" r="1.8" fill="#FFFFFF"/>
      `
    },
    {
      id: "bima-pixel",
      name: "Bima Pixel",
      role: "Animator Motion",
      bg: "#E6F7EF",
      ring: "#065F46",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#E6F7EF"/>
        <path d="M22 52a26 26 0 0 1 52 0" stroke="#065F46" stroke-width="6" fill="none"/>
        <rect x="17" y="46" width="9" height="18" rx="4.5" fill="#065F46"/>
        <rect x="70" y="46" width="9" height="18" rx="4.5" fill="#065F46"/>
        <circle cx="48" cy="54" r="20" fill="#ECC09B"/>
        <path d="M30 42l8-10 10 6 10-6 8 10H30z" fill="#14171F"/>
        <circle cx="40" cy="53" r="3.2" fill="#14171F"/>
        <circle cx="56" cy="53" r="3.2" fill="#14171F"/>
        <rect x="42" y="63" width="12" height="4" rx="2" fill="#065F46"/>
        <polygon points="70,25 77,32 70,39 63,32" fill="#065F46"/>
      `
    },
    {
      id: "sinta-lensa",
      name: "Sinta Lensa",
      role: "Fotografer Studio",
      bg: "#FEF0D8",
      ring: "#93370D",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#FEF0D8"/>
        <circle cx="48" cy="49" r="24" fill="#2A1F1D"/>
        <circle cx="48" cy="55" r="19.5" fill="#F5C8A6"/>
        <path d="M29 47c5-9 33-9 38 0" fill="#2A1F1D"/>
        <circle cx="40" cy="53" r="6" stroke="#93370D" stroke-width="2.6" fill="#FFFFFF"/>
        <circle cx="56" cy="53" r="6" stroke="#93370D" stroke-width="2.6" fill="#FFFFFF"/>
        <line x1="46" y1="53" x2="50" y2="53" stroke="#93370D" stroke-width="2.6"/>
        <circle cx="40" cy="53" r="2.3" fill="#14171F"/>
        <circle cx="56" cy="53" r="2.3" fill="#14171F"/>
        <path d="M44 65c2.5 2 5.5 2 8 0" stroke="#14171F" stroke-width="2.5" stroke-linecap="round" fill="none"/>
      `
    },
    {
      id: "damar-audio",
      name: "Damar Audio",
      role: "Penata Suara",
      bg: "#EAE8FF",
      ring: "#3730A3",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#EAE8FF"/>
        <path d="M21 53a27 27 0 0 1 54 0" stroke="#14171F" stroke-width="5.5" fill="none"/>
        <rect x="16" y="45" width="10" height="20" rx="5" fill="#3730A3"/>
        <rect x="70" y="45" width="10" height="20" rx="5" fill="#3730A3"/>
        <circle cx="48" cy="55" r="20" fill="#E9B893"/>
        <path d="M29 45c3-11 35-11 38 0H29z" fill="#3730A3"/>
        <circle cx="40" cy="54" r="2.9" fill="#14171F"/>
        <circle cx="56" cy="54" r="2.9" fill="#14171F"/>
        <path d="M43 65h10" stroke="#14171F" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M24 63c4 7 12 9 21 9" stroke="#14171F" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <circle cx="46" cy="72" r="3.2" fill="#3730A3"/>
      `
    },
    {
      id: "kirana-riso",
      name: "Kirana Riso",
      role: "Desainer Cetak",
      bg: "#FFE6EC",
      ring: "#B42318",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#FFE6EC"/>
        <circle cx="30" cy="34" r="9" fill="#14171F"/>
        <circle cx="66" cy="34" r="9" fill="#14171F"/>
        <circle cx="48" cy="55" r="20" fill="#F7CEAE"/>
        <path d="M29 46c4-11 34-11 38 0H29z" fill="#14171F"/>
        <rect x="33" y="41" width="30" height="5" rx="2.5" fill="#B42318"/>
        <circle cx="40" cy="54" r="3" fill="#14171F"/>
        <circle cx="56" cy="54" r="3" fill="#14171F"/>
        <path d="M42 64c3.5 3.2 8.5 3.2 12 0" stroke="#B42318" stroke-width="2.8" stroke-linecap="round" fill="none"/>
      `
    },
    {
      id: "tegar-render",
      name: "Tegar Render",
      role: "Artis 3D Viewport",
      bg: "#E0F4F7",
      ring: "#0E7490",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#E0F4F7"/>
        <circle cx="48" cy="55" r="20.5" fill="#E6B692"/>
        <path d="M28 45c2-13 38-13 40 0H28z" fill="#0E7490"/>
        <rect x="29" y="48" width="38" height="12" rx="6" fill="#14171F"/>
        <rect x="33" y="51" width="12" height="6" rx="3" fill="#38BDF8"/>
        <rect x="51" y="51" width="12" height="6" rx="3" fill="#38BDF8"/>
        <path d="M43 67c3 2 7 2 10 0" stroke="#14171F" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <polygon points="72,20 80,25 80,34 72,39 64,34 64,25" stroke="#0E7490" stroke-width="2.2" fill="none"/>
      `
    },
    {
      id: "laras-warna",
      name: "Laras Warna",
      role: "Colorist Sinema",
      bg: "#F6E9FE",
      ring: "#7E22CE",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#F6E9FE"/>
        <path d="M24 52c0-15 10-26 24-26s24 11 24 26v20H24V52z" fill="#3B1D5E"/>
        <circle cx="48" cy="55" r="19.5" fill="#F5CAA8"/>
        <circle cx="40" cy="53" r="3" fill="#14171F"/>
        <circle cx="56" cy="53" r="3" fill="#14171F"/>
        <path d="M43 64c3 2.6 7 2.6 10 0" stroke="#14171F" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <circle cx="67" cy="28" r="5" fill="#C93B0B"/>
        <circle cx="74" cy="34" r="5" fill="#1849A9"/>
        <circle cx="64" cy="36" r="5" fill="#065F46"/>
      `
    },
    {
      id: "galih-tipe",
      name: "Galih Tipe",
      role: "Tipografer Grid",
      bg: "#ECEFF3",
      ring: "#1F2937",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#ECEFF3"/>
        <circle cx="48" cy="55" r="20" fill="#EAC09E"/>
        <rect x="28" y="30" width="40" height="13" rx="4" fill="#1F2937"/>
        <rect x="24" y="41" width="48" height="4" rx="2" fill="#C93B0B"/>
        <rect x="33" y="49" width="12" height="9" rx="2" stroke="#14171F" stroke-width="2.4" fill="#FFFFFF"/>
        <rect x="51" y="49" width="12" height="9" rx="2" stroke="#14171F" stroke-width="2.4" fill="#FFFFFF"/>
        <line x1="45" y1="53" x2="51" y2="53" stroke="#14171F" stroke-width="2.4"/>
        <circle cx="39" cy="53.5" r="2" fill="#14171F"/>
        <circle cx="57" cy="53.5" r="2" fill="#14171F"/>
        <path d="M43 66h10" stroke="#14171F" stroke-width="2.6" stroke-linecap="round"/>
      `
    },
    {
      id: "maya-sinyal",
      name: "Maya Sinyal",
      role: "Pengarah Siaran",
      bg: "#FFF1E6",
      ring: "#C2410C",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#FFF1E6"/>
        <path d="M24 50c0-15 11-25 24-25s24 10 24 25v21H24V50z" fill="#1F2430"/>
        <circle cx="48" cy="54" r="19.5" fill="#F6C9A7"/>
        <rect x="27" y="25" width="42" height="11" rx="3" fill="#14171F"/>
        <line x1="33" y1="25" x2="29" y2="36" stroke="#FFFFFF" stroke-width="2.5"/>
        <line x1="45" y1="25" x2="41" y2="36" stroke="#FFFFFF" stroke-width="2.5"/>
        <line x1="57" y1="25" x2="53" y2="36" stroke="#FFFFFF" stroke-width="2.5"/>
        <circle cx="40" cy="53" r="3" fill="#14171F"/>
        <circle cx="56" cy="53" r="3" fill="#14171F"/>
        <path d="M42 64c3.5 3 8.5 3 12 0" stroke="#C2410C" stroke-width="2.8" stroke-linecap="round" fill="none"/>
      `
    },
    {
      id: "fajar-sketsa",
      name: "Fajar Sketsa",
      role: "Storyboard Artist",
      bg: "#F0F5E5",
      ring: "#3F6212",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#F0F5E5"/>
        <circle cx="48" cy="55" r="20" fill="#EBB995"/>
        <path d="M28 45c4-14 36-14 40 0l-6-3-7 4-7-4-7 4-7-4-6 3z" fill="#3F6212"/>
        <circle cx="40" cy="54" r="3" fill="#14171F"/>
        <circle cx="56" cy="54" r="3" fill="#14171F"/>
        <path d="M43 65c3 2.5 7 2.5 10 0" stroke="#14171F" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <rect x="61" y="24" width="18" height="5" rx="2" transform="rotate(28 61 24)" fill="#C93B0B"/>
      `
    },
    {
      id: "citra-layar",
      name: "Citra Layar",
      role: "Desainer Antarmuka",
      bg: "#E6F0FF",
      ring: "#1D4ED8",
      svgBody: `
        <rect x="8" y="8" width="80" height="80" rx="20" fill="#E6F0FF"/>
        <path d="M25 49c0-14 10-24 23-24s23 10 23 24v22H25V49z" fill="#172554"/>
        <circle cx="48" cy="54" r="19" fill="#F7CCB0"/>
        <rect x="30" y="34" width="36" height="7" rx="3.5" fill="#1D4ED8"/>
        <circle cx="40" cy="53" r="3" fill="#14171F"/>
        <circle cx="56" cy="53" r="3" fill="#14171F"/>
        <path d="M43 63.5c3 2.8 7 2.8 10 0" stroke="#14171F" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <rect x="64" y="64" width="14" height="10" rx="2.5" stroke="#1D4ED8" stroke-width="2.2" fill="#FFFFFF"/>
      `
    }
  ];

  function getCharacter(id) {
    return CHARACTERS.find(c => c.id === id) || CHARACTERS[0];
  }

  function renderAvatarSVG(id, sizePx, decorative) {
    const ch = getCharacter(id);
    const sz = Number(sizePx) || 64;
    const a11y = decorative
      ? `aria-hidden="true"`
      : `role="img" aria-label="Karakter ${ch.name}, ${ch.role}"`;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="${sz}" height="${sz}" class="char-svg" ${a11y}>` +
      `<rect x="4" y="4" width="88" height="88" rx="23" fill="none" stroke="${ch.ring}" stroke-width="3"/>` +
      ch.svgBody +
      `</svg>`
    );
  }

  global.QuizCharacters = {
    list: CHARACTERS,
    get: getCharacter,
    renderSVG: renderAvatarSVG
  };
})(typeof window !== "undefined" ? window : globalThis);
