import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { BillCategory } from 'src/shared/enum';
import { IsBigIntAmountString } from 'src/shared/validators/is-bigint-amount-string.validator';

export class BillersQueryDto {
  @ApiPropertyOptional({ enum: BillCategory })
  @IsOptional()
  @IsEnum(BillCategory)
  category?: BillCategory;
}

export class ValidateBillCustomerDto {
  @ApiProperty({ example: 'aedc-prepaid' })
  @IsString()
  @IsNotEmpty()
  billerCode: string;

  @ApiProperty({ example: '45067198783' })
  @IsString()
  @IsNotEmpty()
  customerId: string;

  @ApiPropertyOptional({ description: 'Required for billers with plans' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  planCode?: string;
}

export class PayBillDto {
  @ApiProperty({ example: 'mtn-airtime' })
  @IsString()
  @IsNotEmpty()
  billerCode: string;

  @ApiProperty({ example: '08031234567' })
  @IsString()
  @IsNotEmpty()
  customerId: string;

  @ApiPropertyOptional({
    description:
      'Face value in kobo. Required unless the plan has a fixed price.',
    example: '10000',
  })
  @IsOptional()
  @IsBigIntAmountString()
  amount?: string;

  @ApiPropertyOptional({ description: 'Required for billers with plans' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  planCode?: string;

  @ApiPropertyOptional({ example: '08031234567' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  phoneNumber?: string;

  @ApiProperty({ example: 'INV-2041' })
  @IsString()
  @IsNotEmpty()
  reference: string;
}
