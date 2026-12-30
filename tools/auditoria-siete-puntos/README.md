# Reproducer S7-01

El archivo contiene dos pruebas de regresión que fallan en el código auditado (HEAD ad57925, carpeta de trabajo del 30 de diciembre de 2026). No requiere vídeo, pesos ni GPU real.

Para reproducir desde la raíz del repositorio, copiar temporalmente `audit-calibration-race.spec.ts` a `frontend/src/app/core/services/` (sus imports son relativos a esa ubicación). No sobrescribir otro archivo de ese nombre. Desde `frontend`, ejecutar:

```powershell
$env:NG_BUILD_MAX_WORKERS='1'
npx ng test --watch=false --include='**/audit-calibration-race.spec.ts'
```

El runner existente utiliza un solo trabajador. Tras la auditoría, retirar únicamente la copia temporal. Cuando se corrija el servicio, incorporar las pruebas a la suite habitual y exigir que pasen.

Resultado observado: tras eliminar, se recibió el objeto anterior en lugar de null; al terminar dos lecturas en orden inverso, se recibió `anterior` en lugar de `nueva`. Ver `docs/auditoria-siete-puntos-2026-12-30.md`.
