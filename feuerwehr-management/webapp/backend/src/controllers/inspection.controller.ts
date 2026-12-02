import { Request, Response } from 'express';
import { prisma } from '../config/database';
import { sendSuccess, sendError, sendPaginated } from '../utils/response';
import { getPagination } from '../utils/pagination';
import { addMonths } from '../utils/dates';
import { categoryUploadDir, removeUpload, sendUpload, toStoredPath } from '../utils/files';
import { createUpload, discardUpload } from '../utils/upload';
import { param } from '../utils/params';

export const inspectionDocUpload = createUpload({
  destination: () => categoryUploadDir('inspection-documents'),
  kinds: ['pdf'],
  rejectMessage: 'Nur PDF-Dateien sind erlaubt',
});

// All inspections (paginated, filterable by result, deviceClassId, year, search)
export async function getInspections(req: Request, res: Response): Promise<void> {
  try {
    const { skip, take, page, limit } = getPagination(req);
    const result = req.query.result as string | undefined;
    const deviceClassId = req.query.deviceClassId ? parseInt(req.query.deviceClassId as string) : undefined;
    const year = req.query.year ? parseInt(req.query.year as string) : undefined;
    const search = req.query.search as string | undefined;

    const where: Record<string, unknown> = {};
    if (result) {
      where.result = result;
    }

    const articleConditions: Record<string, unknown>[] = [];
    if (deviceClassId) {
      articleConditions.push({ deviceSubclass: { deviceClassId } });
    }
    if (search) {
      articleConditions.push({
        OR: [
          { name: { contains: search } },
          { inventoryNumber: { contains: search } },
          { communityInventoryNumber: { contains: search } },
          { mpFeuerInventoryNumber: { contains: search } },
        ],
      });
    }
    if (articleConditions.length > 0) {
      where.article = articleConditions.length === 1 ? articleConditions[0] : { AND: articleConditions };
    }

    if (year) {
      where.inspectedAt = {
        gte: new Date(`${year}-01-01`),
        lt: new Date(`${year + 1}-01-01`),
      };
    }

    const [inspections, total] = await Promise.all([
      prisma.articleInspection.findMany({
        where,
        skip,
        take,
        include: {
          article: {
            include: {
              warehouse: true,
              deviceSubclass: { include: { deviceClass: true } },
            },
          },
          inspectionType: true,
          criterionResults: {
            include: { criterion: true },
            orderBy: { criterion: { sortOrder: 'asc' } },
          },
          documents: true,
        },
        orderBy: (() => {
          const sb = req.query.sortBy as string;
          const sd = (req.query.sortDir as string) === 'asc' ? 'asc' : 'desc';
          if (sb === 'inspectedBy') return { inspectedBy: sd };
          if (sb === 'result') return { result: sd };
          return { inspectedAt: sd || 'desc' };
        })(),
      }),
      prisma.articleInspection.count({ where }),
    ]);

    sendPaginated(res, inspections, total, page, limit);
  } catch (err) {
    throw err;
  }
}

// Articles that are due for inspection
export async function getDueInspections(req: Request, res: Response): Promise<void> {
  try {
    const now = new Date();
    const deviceClassId = req.query.deviceClassId ? parseInt(req.query.deviceClassId as string) : undefined;
    const deviceSubclassId = req.query.deviceSubclassId ? parseInt(req.query.deviceSubclassId as string) : undefined;
    const search = req.query.search as string | undefined;

    const articleWhere: Record<string, unknown> = {
      inspectionInterval: { not: null },
      isDecommissioned: false,
      decommissionedDate: null,
    };
    if (deviceSubclassId) {
      articleWhere.deviceSubclassId = deviceSubclassId;
    } else if (deviceClassId) {
      articleWhere.deviceSubclass = { deviceClassId };
    }
    if (search) {
      articleWhere.OR = [
        { name: { contains: search } },
        { inventoryNumber: { contains: search } },
        { communityInventoryNumber: { contains: search } },
        { mpFeuerInventoryNumber: { contains: search } },
      ];
    }

    const articles = await prisma.article.findMany({
      where: articleWhere,
      include: {
        warehouse: true,
        deviceSubclass: { include: { deviceClass: true } },
        inspections: {
          orderBy: { inspectedAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { name: 'asc' },
    });

    const dueArticles = articles.filter(article => {
      if (article.inspections.length === 0) return true;
      const lastInspection = article.inspections[0];
      return lastInspection.nextDueDate && lastInspection.nextDueDate <= now;
    });

    sendSuccess(res, dueArticles);
  } catch (err) {
    throw err;
  }
}

// Inspection history for a specific article
export async function getArticleInspections(req: Request, res: Response): Promise<void> {
  try {
    const articleId = parseInt(param(req, 'articleId'));
    const inspections = await prisma.articleInspection.findMany({
      where: { articleId },
      include: {
        inspectionType: true,
        criterionResults: {
          include: { criterion: true },
          orderBy: { criterion: { sortOrder: 'asc' } },
        },
        documents: true,
      },
      orderBy: { inspectedAt: 'desc' },
    });
    sendSuccess(res, inspections);
  } catch (err) {
    throw err;
  }
}

// List members who can act as inspectors: those whose linked user account is in
// a permission group whose name contains "Gerätewart" (covers both
// "Gerätewarte" and "Gerätewart + Gruppenführer"). Returns active members only,
// sorted by name, for use in the inspection "Prüfer" dropdown.
export async function getInspectors(_req: Request, res: Response): Promise<void> {
  try {
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        memberId: { not: null },
        OR: [
          { isAdmin: true },
          { group: { br3: true } },
        ],
      },
      include: { member: true },
    });

    const inspectors = users
      .map(u => u.member)
      .filter((m): m is NonNullable<typeof m> => !!m && !m.isInactive && !m.deletedAt)
      .map(m => ({
        id: m.id,
        firstName: m.firstName,
        lastName: m.lastName,
        rank: m.rank,
        name: `${m.firstName} ${m.lastName}`,
      }))
      .sort((a, b) => a.lastName.localeCompare(b.lastName, 'de') || a.firstName.localeCompare(b.firstName, 'de'));

    sendSuccess(res, inspectors);
  } catch (err) {
    throw err;
  }
}

// Get inspection criteria for an article based on its subclass
export async function getInspectionCriteria(req: Request, res: Response): Promise<void> {
  try {
    const articleId = parseInt(param(req, 'articleId'));
    const article = await prisma.article.findUnique({
      where: { id: articleId },
      select: { deviceSubclassId: true },
    });
    if (!article) { sendError(res, 'Artikel nicht gefunden', 404); return; }
    if (!article.deviceSubclassId) { sendSuccess(res, []); return; }

    const criteria = await prisma.inspectionCriterion.findMany({
      where: { deviceSubclassId: article.deviceSubclassId },
      orderBy: { sortOrder: 'asc' },
    });
    sendSuccess(res, criteria);
  } catch (err) {
    throw err;
  }
}

// Create inspection with criterion results, inspection type, and auto-calculated result
export async function createInspection(req: Request, res: Response): Promise<void> {
  try {
    const { articleId, inspectedAt, inspectedBy, inspectionTypeId, notes, criterionResults } = req.body;

    const article = await prisma.article.findUnique({
      where: { id: articleId },
      include: { deviceSubclass: { include: { criteria: true } } },
    });
    if (!article) { sendError(res, 'Artikel nicht gefunden', 404); return; }

    let computedResult = 'passed';
    if (Array.isArray(criterionResults)) {
      if (article.deviceSubclass && article.deviceSubclass.criteria.length > 0) {
        const requiredIds = article.deviceSubclass.criteria.map((c: { id: number }) => c.id);
        const providedIds = criterionResults.map((cr: { criterionId: number }) => cr.criterionId);
        const missing = requiredIds.filter((id: number) => !providedIds.includes(id));
        if (missing.length > 0) {
          sendError(res, 'Nicht alle Prüfkriterien wurden bewertet', 400);
          return;
        }
      }
      const hasNio = criterionResults.some((cr: { result: string }) => cr.result === 'nio');
      computedResult = hasNio ? 'failed' : 'passed';
    }

    // Determine interval: check type-specific schedule first, then fallback to article.inspectionInterval
    let intervalMonths = article.inspectionInterval;
    if (inspectionTypeId) {
      const schedule = await prisma.articleInspectionSchedule.findUnique({
        where: { articleId_inspectionTypeId: { articleId, inspectionTypeId } },
      });
      if (schedule) intervalMonths = schedule.intervalMonths;
    }

    let nextDueDate: Date | null = null;
    if (intervalMonths) {
      nextDueDate = addMonths(new Date(inspectedAt), intervalMonths);
    }

    const inspection = await prisma.$transaction(async (tx) => {
      const insp = await tx.articleInspection.create({
        data: {
          articleId,
          inspectionTypeId: inspectionTypeId || null,
          inspectedAt: new Date(inspectedAt),
          inspectedBy,
          result: computedResult,
          notes: notes || null,
          nextDueDate,
        },
      });

      if (criterionResults && criterionResults.length > 0) {
        await tx.inspectionCriterionResult.createMany({
          data: criterionResults.map((cr: { criterionId: number; result: string }) => ({
            inspectionId: insp.id,
            criterionId: cr.criterionId,
            result: cr.result,
          })),
        });
      }

      return tx.articleInspection.findUnique({
        where: { id: insp.id },
        include: {
          article: {
            include: {
              warehouse: true,
              deviceSubclass: { include: { deviceClass: true } },
            },
          },
          inspectionType: true,
          criterionResults: {
            include: { criterion: true },
            orderBy: { criterion: { sortOrder: 'asc' } },
          },
        },
      });
    });

    sendSuccess(res, inspection, 201);
  } catch (err) {
    throw err;
  }
}

// Update inspection
export async function updateInspection(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(param(req, 'id'));
    const { inspectedAt, inspectedBy, inspectionTypeId, notes, criterionResults } = req.body;

    const existing = await prisma.articleInspection.findUnique({
      where: { id },
      include: { article: true },
    });
    if (!existing) { sendError(res, 'Prüfung nicht gefunden', 404); return; }

    let nextDueDate = existing.nextDueDate;
    const effectiveInspectedAt = inspectedAt ? new Date(inspectedAt) : existing.inspectedAt;
    const effectiveTypeId = inspectionTypeId !== undefined ? (inspectionTypeId || null) : existing.inspectionTypeId;
    if (inspectedAt || inspectionTypeId !== undefined) {
      let intervalMonths = existing.article.inspectionInterval;
      if (effectiveTypeId) {
        const schedule = await prisma.articleInspectionSchedule.findUnique({
          where: { articleId_inspectionTypeId: { articleId: existing.articleId, inspectionTypeId: effectiveTypeId } },
        });
        if (schedule) intervalMonths = schedule.intervalMonths;
      }
      if (intervalMonths) {
        nextDueDate = addMonths(effectiveInspectedAt, intervalMonths);
      }
    }

    let computedResult = existing.result;
    if (criterionResults && criterionResults.length > 0) {
      const hasNio = criterionResults.some((cr: { result: string }) => cr.result === 'nio');
      computedResult = hasNio ? 'failed' : 'passed';
    }

    const inspection = await prisma.$transaction(async (tx) => {
      const data: Record<string, unknown> = {
        inspectedAt: inspectedAt ? new Date(inspectedAt) : undefined,
        inspectedBy,
        result: computedResult,
        notes: notes !== undefined ? notes || null : undefined,
        nextDueDate,
      };
      if (inspectionTypeId !== undefined) data.inspectionTypeId = inspectionTypeId || null;

      const insp = await tx.articleInspection.update({ where: { id }, data });

      if (criterionResults && criterionResults.length > 0) {
        await tx.inspectionCriterionResult.deleteMany({ where: { inspectionId: id } });
        await tx.inspectionCriterionResult.createMany({
          data: criterionResults.map((cr: { criterionId: number; result: string }) => ({
            inspectionId: id,
            criterionId: cr.criterionId,
            result: cr.result,
          })),
        });
      }

      return tx.articleInspection.findUnique({
        where: { id: insp.id },
        include: {
          article: { include: { warehouse: true } },
          inspectionType: true,
          criterionResults: {
            include: { criterion: true },
            orderBy: { criterion: { sortOrder: 'asc' } },
          },
        },
      });
    });

    sendSuccess(res, inspection);
  } catch (err) {
    throw err;
  }
}

// Report endpoint: full inspection details for PDF generation
export async function getInspectionReport(req: Request, res: Response): Promise<void> {
  try {
    const deviceClassId = req.query.deviceClassId ? parseInt(req.query.deviceClassId as string) : undefined;
    const year = req.query.year ? parseInt(req.query.year as string) : undefined;
    const search = req.query.search as string | undefined;

    const where: Record<string, unknown> = {};

    const articleConditions: Record<string, unknown>[] = [];
    if (deviceClassId) {
      articleConditions.push({ deviceSubclass: { deviceClassId } });
    }
    if (search) {
      articleConditions.push({
        OR: [
          { name: { contains: search } },
          { inventoryNumber: { contains: search } },
          { communityInventoryNumber: { contains: search } },
          { mpFeuerInventoryNumber: { contains: search } },
        ],
      });
    }
    if (articleConditions.length > 0) {
      where.article = articleConditions.length === 1 ? articleConditions[0] : { AND: articleConditions };
    }

    if (year) {
      where.inspectedAt = {
        gte: new Date(`${year}-01-01`),
        lt: new Date(`${year + 1}-01-01`),
      };
    }

    const inspections = await prisma.articleInspection.findMany({
      where,
      include: {
        article: {
          include: {
            warehouse: true,
            deviceSubclass: { include: { deviceClass: true } },
          },
        },
        inspectionType: true,
        criterionResults: {
          include: { criterion: true },
          orderBy: { criterion: { sortOrder: 'asc' } },
        },
      },
      orderBy: [
        { article: { name: 'asc' } },
        { inspectedAt: 'desc' },
      ],
    });

    sendSuccess(res, inspections);
  } catch (err) {
    throw err;
  }
}

// Inspection document endpoints
export async function getInspectionDocuments(req: Request, res: Response): Promise<void> {
  try {
    const inspectionId = parseInt(param(req, 'id'));
    const docs = await prisma.inspectionDocument.findMany({
      where: { inspectionId },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, docs);
  } catch (err) {
    throw err;
  }
}

export async function uploadInspectionDocument(req: Request, res: Response): Promise<void> {
  try {
    if (!req.file) { sendError(res, 'Keine Datei hochgeladen', 400); return; }
    const inspectionId = parseInt(param(req, 'id'));

    const inspection = await prisma.articleInspection.findUnique({ where: { id: inspectionId } });
    if (!inspection) { discardUpload(req.file); sendError(res, 'Prüfung nicht gefunden', 404); return; }

    const doc = await prisma.inspectionDocument.create({
      data: {
        inspectionId,
        fileName: req.file.originalname,
        filePath: toStoredPath(req.file.path),
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
        uploadedBy: req.user?.username || 'System',
      },
    });
    sendSuccess(res, doc, 201);
  } catch (err) {
    discardUpload(req.file);
    throw err;
  }
}

export async function downloadInspectionDocument(req: Request, res: Response): Promise<void> {
  try {
    const doc = await prisma.inspectionDocument.findUnique({ where: { id: parseInt(param(req, 'docId')) } });
    if (!doc) { sendError(res, 'Dokument nicht gefunden', 404); return; }
    sendUpload(res, doc.filePath, doc.fileName, doc.mimeType);
  } catch (err) {
    throw err;
  }
}

export async function deleteInspectionDocument(req: Request, res: Response): Promise<void> {
  try {
    const doc = await prisma.inspectionDocument.findUnique({ where: { id: parseInt(param(req, 'docId')) } });
    if (!doc) { sendError(res, 'Dokument nicht gefunden', 404); return; }
    removeUpload(doc.filePath);
    await prisma.inspectionDocument.delete({ where: { id: doc.id } });
    sendSuccess(res, { message: 'Dokument gelöscht' });
  } catch (err) {
    throw err;
  }
}
