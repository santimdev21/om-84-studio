OM-84 Studio — Carpeta de Sonidos Mecánicos de Botones (Foley)

Archivos WAV reales incluidos y usados por el motor de foley:
  - chord-down-1.wav, chord-down-2.wav, chord-down-3.wav  (pulsación de botones de acordes)
  - chord-up-1.wav, chord-up-2.wav, chord-up-3.wav        (soltar botón de acorde)
  - switch-click-1.wav, switch-click-2.wav, switch-click-3.wav (pulsador plástico seco)
  - power-clunk-1.wav, power-clunk-2.wav                    (interruptor firme para POWER / STOP)

`foleyData.js` embebe estos 11 WAV en base64 (UMD `OmniFoleyData`) como respaldo
para apertura directa vía `file://` o si falla la carga HTTP. El motor
`js/audio/buttonFoley.js` hace round-robin con micro-pitch y ganancia variables
sin pasar por la cadena de efectos ni por el grabador WAV.
