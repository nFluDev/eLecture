import { Controller, Get } from '@nestjs/common';
import type { UniversityListItem } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';

@Controller('universities')
export class UniversitiesController {
  constructor(private readonly prisma: PrismaService) {}

  /** Public list used by the searchable university picker on the register page. */
  @Get()
  async list(): Promise<UniversityListItem[]> {
    const universities = await this.prisma.university.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true },
    });
    return universities;
  }
}
