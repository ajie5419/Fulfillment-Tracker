export default defineAdminHandler(async () => prisma.projectSigners.findUnique({ where: { id: 1 } }))
