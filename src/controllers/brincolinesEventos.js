function errorDatos(mensaje) {
    const error = new Error(mensaje);
    error.status = 400;
    return error;
}

// VALIDAR BRINCOLINES SELECCIONADOS
async function validarBrincolines(db, seleccion, maximo, inicio, fin) {
    const lista = seleccion == null
        ? []
        : Array.isArray(seleccion) ? seleccion : [seleccion];

    const ids = lista.map(Number);

    if (
        ids.some(id => !Number.isSafeInteger(id) || id <= 0) ||
        new Set(ids).size !== ids.length
    ) {
        throw errorDatos('Selección de brincolines inválida.');
    }

    if (ids.length > Number(maximo)) {
        throw errorDatos(
            `El salón permite máximo ${maximo} brincolines.`
        );
    }

    ids.sort((a, b) => a - b);

    for (const id of ids) {
        const [unidades] = await db.query(`
            SELECT id, nombre
            FROM brincolines
            WHERE id = ?
              AND activo = 1
              AND estado_fisico = 'operativo'
            FOR UPDATE
        `, [id]);

        if (!unidades.length) {
            throw errorDatos('Un brincolín ya no está disponible.');
        }
    }

    for (const id of ids) {
        const [ocupaciones] = await db.query(`
            SELECT o.id
            FROM ocupaciones_brincolines o
            LEFT JOIN reservaciones_evento e
                ON e.id = o.reservacion_evento_id
            WHERE o.brincolin_id = ?
              AND o.estado IN ('reservado', 'en_uso')
              AND (
                  o.estado = 'en_uso'
                  OR e.estado IN ('en_curso', 'finalizada')
                  OR (o.inicio < ? AND o.fin > ?)
              )
            LIMIT 1
            FOR UPDATE
        `, [id, fin, inicio]);

        if (ocupaciones.length) {
            throw errorDatos(
                'Un brincolín seleccionado ya está ocupado.'
            );
        }
    }

    return ids;
}

// GUARDAR ASIGNACIONES
async function guardarBrincolines(db, reservacionId, ids, inicio, fin) {
    for (const id of ids) {
        await db.query(`
            INSERT INTO ocupaciones_brincolines
            (
                brincolin_id,
                reservacion_evento_id,
                inicio,
                fin,
                estado
            )
            VALUES (?, ?, ?, ?, 'reservado')
        `, [id, reservacionId, inicio, fin]);
    }
}

module.exports = {
    validarBrincolines,
    guardarBrincolines
};