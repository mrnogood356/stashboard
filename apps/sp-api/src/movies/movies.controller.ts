import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { SubmitSceneRequestDto } from '../requests/dto/submit-scene-request.dto';
import {
  type MovieDetailsDto,
  type MovieFeedResponseDto,
  type MovieRequestOptionsDto,
  MoviesQueryDto,
  type SubmitMovieRequestResponseDto,
} from './dto/movies.dto';
import { MoviesService } from './movies.service';

/** Full movies from ThePornDB, a catalog of their own (issue #193). */
@Controller('api/movies')
export class MoviesController {
  constructor(private readonly moviesService: MoviesService) {}

  @Get()
  getMovies(@Query() query: MoviesQueryDto): Promise<MovieFeedResponseDto> {
    return this.moviesService.getMovies(query);
  }

  @Get(':movieId/options')
  getRequestOptions(
    @Param('movieId') movieId: string,
  ): Promise<MovieRequestOptionsDto> {
    return this.moviesService.getRequestOptions(movieId);
  }

  @Post(':movieId/request')
  submitRequest(
    @Param('movieId') movieId: string,
    @Body() body: SubmitSceneRequestDto,
  ): Promise<SubmitMovieRequestResponseDto> {
    return this.moviesService.submitRequest(movieId, body);
  }

  @Get(':movieId')
  getMovie(@Param('movieId') movieId: string): Promise<MovieDetailsDto> {
    return this.moviesService.getMovie(movieId);
  }
}
