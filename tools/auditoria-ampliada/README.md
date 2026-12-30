# Reproducciones de la auditoría ampliada

Copiar temporalmente `audit-delete-state.spec.ts` a `frontend/src/app/core/services/`, sin sobrescribir otro archivo. Sus imports son relativos a esa ubicación. Desde `frontend`:

```powershell
$env:NG_BUILD_MAX_WORKERS='1'
npx ng test --watch=false --include='**/audit-delete-state.spec.ts'
```

Al auditar, cinco casos: cuatro fallaron (permisos de borrado en dos servicios, reconstrucción desde tramo pendiente e imagen fallida marcada lista); uno pasó (lectura de jugadores descartada tras borrar). Retirar después solo la copia temporal. Al corregir, mover las regresiones a la suite habitual y exigir que pasen.

Informe: `docs/auditoria-ampliada-2026-12-30.md`.
