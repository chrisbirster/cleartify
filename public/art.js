const art = {
  Forms: `<path fill="#263fc2" d="M18 132L56 108Q61 105 70 105H205Q216 105 216 116V198Q216 205 209 210L172 234H18Z"/>
<path fill="#8eaeff" d="M11 134L55 106Q58 104 66 104H204Q209 104 213 108L170 137Z"/>
<path fill="#111729" d="M49 124L66 114H180L164 124Z"/>
<g transform="translate(9 -4)">
<path fill="#c6d8ff" d="M67 124L75 31Q76 20 86 20H167Q180 20 179 34L169 121L164 126H66Z"/>
<path fill="white" d="M54 127L62 24Q63 14 73 14H153Q165 14 164 26L156 127Z"/>
<path fill="#10182e" stroke="none" d="M77 29H129L128 36H76Z"/>
<g transform="skewX(-5)">
<g fill="#b2c8ff" stroke-width="2.2"><rect x="79" y="49" width="14" height="14" rx="3"/><rect x="79" y="75" width="14" height="14" rx="3"/><rect x="79" y="101" width="14" height="14" rx="3" fill="white"/></g>
<path fill="none" d="M83 53L88 58L97 46M83 79L88 84L97 72M103 56H147M103 82H140M103 108H145"/>
</g></g>
<path d="M49 124H164" stroke-width="4"/>
<rect x="6" y="132" width="170" height="104" rx="13" fill="#526fff"/>
<path d="M14 144Q15 140 22 140H161" stroke="#a6c6ff" fill="none" stroke-width="3"/>
<circle cx="24" cy="151" r="5" fill="#c2fabe" stroke-width="2.2"/>
<path d="M186 155l20-13m-20 23 20-13m-20 23 20-13" fill="none" stroke-width="3"/>
<text x="91" y="195" text-anchor="middle" fill="#fff" stroke="none">Forms</text>
<path d="M132 221h27" stroke-width="4"/>
<path d="M15 165v48" stroke-width="2.2" stroke="#7996ff"/>`,
  Leads: `<path fill="#eb572e" d="M13 126L53 103Q60 99 68 99H210Q219 99 219 110V197Q219 204 212 209L171 233H13Z"/>
<path fill="#ffac86" d="M11 129L54 103Q60 99 68 99H209Q215 99 217 104L174 132Z"/>
<path d="M42 120L65 107H195L173 120Z" fill="#171b29"/>
<g transform="rotate(8 129 98)">
<rect x="75" y="13" width="118" height="96" rx="10" fill="#ffba8d"/>
<rect x="70" y="9" width="118" height="96" rx="10" fill="white"/>
<path d="M85 26H143M85 36H165" fill="none" stroke-width="3.5"/></g>
<path d="M55 118V59Q55 48 66 48H165Q175 48 175 59V118Z" fill="#ffae86"/>
<path d="M48 119V55Q48 43 60 43H157Q168 43 168 55V119Z" fill="#fff"/>
<path d="M57 57H67" stroke-width="3"/>
<circle cx="80" cy="76" r="10" fill="#ff9973" stroke-width="2.6"/>
<path d="M62 105Q62 90 80 90Q98 90 98 105Z" fill="#ff9973" stroke-width="2.6"/>
<path d="M111 77H151M111 88H141" stroke-width="4"/>
<path d="M43 120H173" stroke-width="4"/>
<path fill="#ff835e" d="M6 141Q6 129 19 129H62Q69 129 73 134L82 142H164Q177 142 177 155V222Q177 235 164 235H19Q6 235 6 222Z"/>
<path d="M15 144Q15 137 22 137H59M82 150H162" stroke="#ffbea4" fill="none" stroke-width="3"/>
<path d="M187 165l21-13m-21 23 21-13m-21 23 21-13" fill="none" stroke-width="3"/>
<text x="91" y="202" text-anchor="middle" fill="#171b29" stroke="none">Leads</text>
<circle cx="156" cy="217" r="5" fill="#ffcf79" stroke-width="2.2"/>`,
  Forge: `<path fill="#efa525" d="M17 126L57 102Q62 99 70 99H208Q220 99 220 111V198Q220 207 211 211L175 234H17Z"/>
<path fill="#ffea93" d="M12 128L54 103Q60 99 70 99H208Q214 99 218 103L175 132Z"/>
<path d="M57 120L73 110H168L151 120Z" fill="#171b29"/>
<path d="M107 117L113 79H76L146 7L155 12L137 60H170L117 117Z" fill="#ffac2d"/>
<path d="M104 118L110 78H75L146 7L127 59H165L109 118Z" fill="#fff"/>
<path d="M98 65L121 42L113 65Z" fill="#ffcd3f" stroke="none"/>
<path d="M57 120H151" stroke-width="4"/>
<rect x="6" y="126" width="174" height="110" rx="13" fill="#ffcf42"/>
<path d="M15 141Q15 134 23 134H162" stroke="#ffec9b" fill="none" stroke-width="3"/>
<path d="M191 158l18-12m-18 22 18-12m-18 22 18-12" fill="none"/>
<text x="92" y="191" text-anchor="middle" fill="#171b29" stroke="none">Forge</text>
<path d="M22 219h5m8 0h5m8 0h5" stroke-width="4"/>
<rect x="135" y="208" width="31" height="13" rx="6.5" stroke-width="2.4" fill="#171b29"/>
<circle cx="158" cy="214.5" r="5" fill="white" stroke="none"/>`,
}
const shape = (name) =>
  `<g stroke="#13192b" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round" font-family="DM, sans-serif" font-weight="700" font-size="34" letter-spacing="-1.7">${art[name]}</g>`
const miniArt = (name) =>
  `<svg aria-hidden="true" class="miniart" viewBox="0 0 230 245">${shape(name)}</svg>`
const machine = () => `<svg class="machine" aria-hidden="true" viewBox="0 0 666 540" fill="none">
<defs>
<pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="1.15" fill="#bdc7dc"/></pattern>
<radialGradient id="fade"><stop offset=".6" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient>
<mask id="m"><ellipse cx="337" cy="275" rx="371" ry="283" fill="url(#fade)"/></mask>
</defs>
<path d="M0 0H666V540H0z" fill="url(#dots)" mask="url(#m)"/>
<g fill="#e5eaf8">
<ellipse cx="197" cy="244" rx="111" ry="17"/>
<ellipse cx="509" cy="339" rx="115" ry="18"/>
<ellipse cx="295" cy="508" rx="113" ry="18"/>
</g>
<g stroke-linecap="round" stroke-linejoin="round">
<path id="wire1" d="M263 184H335Q361 184 361 210V243Q361 270 390 270H435" stroke="#141929" stroke-width="11"/>
<path id="wire2" d="M546 313V393Q546 437 504 437H373" stroke="#141929" stroke-width="11"/>
<path id="wire3" d="M204 439H117Q59 439 59 382V355Q59 304 109 304H148Q178 304 178 273V200" stroke="#141929" stroke-width="11"/>
<g stroke="#fff" stroke-width="3.5" stroke-dasharray="12 450" class="flow">
<path d="M263 184H335Q361 184 361 210V243Q361 270 390 270H435"/>
<path d="M546 313V393Q546 437 504 437H373"/>
<path d="M204 439H117Q59 439 59 382V355Q59 304 109 304H148Q178 304 178 273V200"/>
</g>
<g stroke="#141929" stroke-width="3.5" fill="#f1f3fc">
<rect x="274" y="172" width="23" height="24" rx="4"/><rect x="165" y="234" width="26" height="20" rx="4"/>
<rect x="395" y="258" width="27" height="24" rx="4"/><rect x="533" y="320" width="26" height="26" rx="4"/>
<rect x="385" y="425" width="25" height="24" rx="4"/><rect x="175" y="427" width="27" height="24" rx="4"/>
</g>
<g stroke="#13192b" stroke-width="3.5" fill="#fff"><circle cx="361" cy="226" r="11"/><circle cx="361" cy="226" r="4" fill="#4966ff" stroke="none"/>
<circle cx="59" cy="366" r="11"/><circle cx="59" cy="366" r="4" fill="#ffb731" stroke="none"/>
<circle cx="472" cy="437" r="11"/><circle cx="472" cy="437" r="4" fill="#ff835e" stroke="none"/></g>
<g transform="translate(69 9)">${shape('Forms')}</g>
<g transform="translate(405 100)">${shape('Leads')}</g>
<g transform="translate(184 267)">${shape('Forge')}</g>
<g stroke="#141929" stroke-width="4"><path d="M95 92L71 83M112 71L95 48M132 62L126 38M248 336L227 325M266 316L255 295M357 308L372 290M372 331L397 324M591 384l16 12M586 396l5 17"/>
</g>
<path d="M276 90C343 26 436 137 390 145C355 151 386 60 477 60" stroke="#161c32" stroke-dasharray="6 8" stroke-width="3"/>
<g transform="translate(470 16) rotate(4 48 37)" stroke="#141929" stroke-width="3.6">
<path d="M2 34L104 1L74 80L49 57L33 68L29 49Z" fill="#fff"/>
<path d="M33 68L29 49L104 1L43 53Z" fill="#84a7ff"/><path d="M33 68L43 53L49 57Z" fill="#3555ef"/>
</g>
<path d="M32 246Q32 268 10 268Q32 268 32 290Q32 268 54 268Q32 268 32 246M606 61Q606 80 587 80Q606 80 606 99Q606 80 625 80Q606 80 606 61M485 456Q485 478 463 478Q485 478 485 500Q485 478 507 478Q485 478 485 456" fill="#161b2d" stroke="#161b2d" stroke-width="2.5"/>
</g></svg>`
