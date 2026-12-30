# Reproducciones de la auditoría ampliada

Los fallos están corregidos. Sus pruebas corren con las demás, en `frontend/src/app/core/services/silent-failures.spec.ts`:

```
cd frontend
npx ng test --watch=false --include='**/silent-failures.spec.ts'
```
