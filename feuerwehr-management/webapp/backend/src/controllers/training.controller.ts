import { Request, Response } from 'express';
import path from 'path';
import { prisma } from '../config/database';
import { sendSuccess, sendError, sendPaginated } from '../utils/response';
import { getPagination } from '../utils/pagination';
import { convertDates } from '../utils/dates';
import { pickWritable } from '../utils/body';
import { categoryUploadDir, removeUpload, sendUpload, toStoredPath } from '../utils/files';
import { createUpload, discardUpload } from '../utils/upload';
import { param } from '../utils/params';

const COURSE_DATE_FIELDS = ['startDate', 'endDate'];
const VALID_QUALIFICATION_FIELDS = [
  'qualLicenseB', 'qualLicenseC', 'qualFirstAid', 'qualRadioOperator',
  'qualMachinist', 'qualTruppmann', 'qualTruppfuehrer', 'qualGruppenfuehrer',
  'qualZugfuehrer', 'qualRettSan', 'qualFwSan', 'qualVerbandfuehrer',
  'qualAGT', 'qualTH1',
];

async function applyQualificationFromCourse(memberId: number, categoryId: number, status: string) {
  if (status !== 'completed') return;
  const category = await prisma.courseCategory.findUnique({ where: { id: categoryId } });
  if (!category?.qualificationField) return;
  if (!VALID_QUALIFICATION_FIELDS.includes(category.qualificationField)) return;
  await prisma.member.update({
    where: { id: memberId },
    data: { [category.qualificationField]: true },
  });
}

export const certificateUpload = createUpload({
  destination: () => categoryUploadDir('certificates'),
  kinds: ['pdf', 'jpeg', 'png'],
  field: 'certificate',
  rejectMessage: 'Nur PDF- und Bilddateien sind erlaubt',
});

export async function getCourses(req: Request, res: Response): Promise<void> {
  try {
    const { skip, take, page, limit } = getPagination(req);
    const { memberId, categoryId, status, search } = req.query;

    const where: Record<string, unknown> = {};
    if (memberId) where.memberId = parseInt(memberId as string);
    if (categoryId) where.categoryId = parseInt(categoryId as string);
    if (status) where.status = status as string;
    if (search) {
      where.member = {
        OR: [
          { firstName: { contains: search as string } },
          { lastName: { contains: search as string } },
        ],
      };
    }

    const [courses, total] = await Promise.all([
      prisma.course.findMany({
        where,
        skip,
        take,
        include: {
          category: true,
          member: { select: { id: true, firstName: true, lastName: true, rank: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.course.count({ where }),
    ]);

    sendPaginated(res, courses, total, page, limit);
  } catch (err) {
    throw err;
  }
}

export async function createCourse(req: Request, res: Response): Promise<void> {
  try {
    const course = await prisma.course.create({
      data: convertDates(pickWritable('Course', req.body), COURSE_DATE_FIELDS) as any,
      include: { category: true, member: { select: { id: true, firstName: true, lastName: true } } },
    });
    await applyQualificationFromCourse(course.memberId, course.categoryId, course.status);
    sendSuccess(res, course, 201);
  } catch (err) {
    throw err;
  }
}

export async function getCourse(req: Request, res: Response): Promise<void> {
  try {
    const course = await prisma.course.findUnique({
      where: { id: parseInt(param(req, 'id')) },
      include: { category: true, member: { select: { id: true, firstName: true, lastName: true, rank: true } } },
    });
    if (!course) { sendError(res, 'Lehrgang nicht gefunden', 404); return; }
    sendSuccess(res, course);
  } catch (err) {
    throw err;
  }
}

export async function updateCourse(req: Request, res: Response): Promise<void> {
  try {
    const course = await prisma.course.update({
      where: { id: parseInt(param(req, 'id')) },
      data: convertDates(pickWritable('Course', req.body), COURSE_DATE_FIELDS) as any,
      include: { category: true },
    });
    await applyQualificationFromCourse(course.memberId, course.categoryId, course.status);
    sendSuccess(res, course);
  } catch (err) {
    throw err;
  }
}

export async function deleteCourse(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(param(req, 'id'));
    const existing = await prisma.course.findUnique({ where: { id }, select: { certificatePath: true } });
    await prisma.course.delete({ where: { id } });
    removeUpload(existing?.certificatePath);
    sendSuccess(res, { message: 'Lehrgang gelöscht' });
  } catch (err) {
    throw err;
  }
}

// Certificate upload
export async function uploadCertificate(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(param(req, 'id'));
    if (!req.file) { sendError(res, 'Keine Datei hochgeladen', 400); return; }

    const course = await prisma.course.findUnique({ where: { id } });
    if (!course) { discardUpload(req.file); sendError(res, 'Lehrgang nicht gefunden', 404); return; }

    const updated = await prisma.course.update({
      where: { id },
      data: { certificatePath: toStoredPath(req.file.path) },
      include: { category: true, member: { select: { id: true, firstName: true, lastName: true, rank: true } } },
    });

    // Delete old certificate only after the DB points at the new one
    removeUpload(course.certificatePath);
    sendSuccess(res, updated);
  } catch (err) {
    discardUpload(req.file);
    throw err;
  }
}

export async function downloadCertificate(req: Request, res: Response): Promise<void> {
  try {
    const course = await prisma.course.findUnique({
      where: { id: parseInt(param(req, 'id')) },
      include: { category: { select: { name: true } }, member: { select: { firstName: true, lastName: true } } },
    });
    if (!course || !course.certificatePath) { sendError(res, 'Keine Urkunde vorhanden', 404); return; }
    // Stored names are random UUIDs; offer a readable download name instead
    const label = [`Urkunde`, course.category?.name, course.member?.lastName, course.member?.firstName]
      .filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '');
    sendUpload(res, course.certificatePath, `${label}${path.extname(course.certificatePath)}`);
  } catch (err) {
    throw err;
  }
}

export async function deleteCertificate(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(param(req, 'id'));
    const course = await prisma.course.findUnique({ where: { id } });
    if (!course) { sendError(res, 'Lehrgang nicht gefunden', 404); return; }

    await prisma.course.update({ where: { id }, data: { certificatePath: null } });
    removeUpload(course.certificatePath);
    sendSuccess(res, { message: 'Urkunde gelöscht' });
  } catch (err) {
    throw err;
  }
}

// Categories
export async function getCategories(_req: Request, res: Response): Promise<void> {
  try {
    const cats = await prisma.courseCategory.findMany({ orderBy: { name: 'asc' } });
    sendSuccess(res, cats);
  } catch (err) {
    throw err;
  }
}

export async function createCategory(req: Request, res: Response): Promise<void> {
  try {
    const cat = await prisma.courseCategory.create({ data: pickWritable('CourseCategory', req.body) as any });
    sendSuccess(res, cat, 201);
  } catch (err) {
    throw err;
  }
}

export async function updateCategory(req: Request, res: Response): Promise<void> {
  try {
    const cat = await prisma.courseCategory.update({
      where: { id: parseInt(param(req, 'id')) },
      data: pickWritable('CourseCategory', req.body),
    });
    sendSuccess(res, cat);
  } catch (err) {
    throw err;
  }
}

export async function deleteCategory(req: Request, res: Response): Promise<void> {
  try {
    await prisma.courseCategory.delete({ where: { id: parseInt(param(req, 'id')) } });
    sendSuccess(res, { message: 'Kategorie gelöscht' });
  } catch (err) {
    throw err;
  }
}
