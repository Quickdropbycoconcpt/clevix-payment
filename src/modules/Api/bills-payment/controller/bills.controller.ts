import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from 'src/modules/authentication/decorators/current-user.decorator';
import type { JwtPayload } from 'src/modules/authentication/interface/jwt-payload.interface';
import { ApiJwtAuthGuard } from 'src/modules/authentication/guards/api-guard';
import { BillersService } from '../service/billers.service';
import {
  BillersQueryDto,
  PayBillDto,
  ValidateBillCustomerDto,
} from '../dto/bills.dto';
import { BillPaymentsService } from '../service/bill-payments.service';

@ApiTags('BILLS PAYMENT API')
@Controller('v1/bills')
@ApiBearerAuth('bearer')
@UseGuards(ApiJwtAuthGuard)
export class BillsController {
  constructor(
    private readonly billersService: BillersService,
    private readonly billPaymentsService: BillPaymentsService,
  ) {}

  @Get('categories')
  async categories(@CurrentUser() user: JwtPayload) {
    return this.billersService.getCategories(user);
  }

  @Get('billers')
  async billers(
    @Query() query: BillersQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.billersService.getBillers(user, query.category);
  }

  @Get('billers/:billerCode/plans')
  async plans(
    @Param('billerCode') billerCode: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.billersService.getPlans(user, billerCode);
  }

  @Post('validate')
  async validate(
    @Body() body: ValidateBillCustomerDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.billersService.validateCustomer(user, body);
  }

  @Post('pay')
  async pay(@Body() body: PayBillDto, @CurrentUser() user: JwtPayload) {
    return this.billPaymentsService.pay(body, user);
  }

  @Get('status/:reference')
  async status(
    @Param('reference') reference: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.billPaymentsService.getStatus(reference, user);
  }
}
